//! Mailcow-style DNS records page API: for a hosted domain, list every DNS
//! record the operator must publish (A/MX/SPF/DKIM/DMARC/autoconfig/SRV/
//! MTA-STS/TLS-RPT) and check live DNS to report ok/missing/mismatch.
//!
//! Records are published at the domain's DNS provider, not on this server;
//! this endpoint only computes the expected values and verifies them.

use std::time::Duration;

use axum::{
    extract::{Path, State},
    Json,
};
use serde::Serialize;
use tokio::net::UdpSocket;
use tokio::time::timeout;

use crate::api::{auth::AuthenticatedAdmin, error::ApiResult, state::AppState};
use crate::core::MailoxError;

#[derive(Debug, Clone, Serialize)]
pub struct DnsRecord {
    /// Record type: A, MX, TXT, CNAME, SRV.
    pub record_type: String,
    /// Fully qualified record name.
    pub name: String,
    /// Value to publish at the DNS provider.
    pub value: String,
    /// MX/SRV priority where applicable.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub priority: Option<u16>,
    /// Required for mail to work vs. recommended/optional.
    pub required: bool,
    /// What this record is for (shown in the panel).
    pub purpose: String,
    /// ok | missing | mismatch | unknown (check failed / not checkable)
    pub status: String,
    /// Values currently found in public DNS.
    pub found: Vec<String>,
    /// Extra guidance (e.g. PTR is set at the VPS provider, not domain DNS).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct DnsRecordsResponse {
    pub domain: String,
    pub hostname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_ip: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_ipv6: Option<String>,
    pub records: Vec<DnsRecord>,
    /// PTR is set at the VPS provider, not in domain DNS.
    pub ptr_note: String,
}

fn rec(
    record_type: &str,
    name: String,
    value: String,
    priority: Option<u16>,
    required: bool,
    purpose: &str,
) -> DnsRecord {
    DnsRecord {
        record_type: record_type.into(),
        name,
        value,
        priority,
        required,
        purpose: purpose.into(),
        status: "unknown".into(),
        found: Vec::new(),
        note: None,
    }
}

/// `178.18.243.148` -> `148.243.18.178.in-addr.arpa`.
pub fn reverse_ipv4_name(ip: &str) -> Option<String> {
    let octets: Vec<&str> = ip.trim().split('.').collect();
    if octets.len() != 4 || octets.iter().any(|o| o.parse::<u8>().is_err()) {
        return None;
    }
    Some(format!(
        "{}.{}.{}.{}.in-addr.arpa",
        octets[3], octets[2], octets[1], octets[0]
    ))
}

/// IPv6 -> nibble-reversed `ip6.arpa` name.
pub fn reverse_ipv6_name(ip: &std::net::Ipv6Addr) -> String {
    let mut nibbles: Vec<String> = Vec::with_capacity(32);
    for byte in ip.octets().iter().rev() {
        nibbles.push(format!("{:x}", byte & 0x0f));
        nibbles.push(format!("{:x}", byte >> 4));
    }
    format!("{}.ip6.arpa", nibbles.join("."))
}

/// Build the expected record set for `domain` served by `hostname`.
/// `dkim` is (selector, dns_txt_record) pairs of active keys.
pub fn expected_records(
    domain: &str,
    hostname: &str,
    public_ip: Option<&str>,
    server_ipv6: Option<&str>,
    dkim: &[(String, String)],
) -> Vec<DnsRecord> {
    let domain = domain.trim_end_matches('.').to_ascii_lowercase();
    let hostname = hostname.trim_end_matches('.').to_ascii_lowercase();
    let mut out = vec![
        rec(
            "A",
            hostname.clone(),
            public_ip.unwrap_or("<server public IP>").into(),
            None,
            true,
            "Mail host / panel address (https://hostname)",
        ),
        rec(
            "MX",
            domain.clone(),
            hostname.clone(),
            Some(10),
            true,
            "Where incoming mail for this domain is delivered",
        ),
        rec(
            "TXT",
            domain.clone(),
            "v=spf1 mx -all".into(),
            None,
            true,
            "SPF: only this server may send mail for the domain",
        ),
    ];
    // HELO/EHLO SPF: TXT on the mail hostname itself. Fixes
    // SPF_HELO_NONE in spam checks (mail-tester etc.).
    let mut helo_spf = rec(
        "TXT",
        hostname.clone(),
        "v=spf1 a -all".into(),
        None,
        false,
        "SPF for the mail hostname (HELO/EHLO identity)",
    );
    helo_spf.note = Some(
        "Recommended. Receiving servers check SPF for the HELO hostname too; without this TXT record on the mail subdomain they report SPF_HELO_NONE."
            .into(),
    );
    out.push(helo_spf);
    // PTR / reverse DNS: checked live, but set at the VPS/hosting
    // provider panel — it cannot be published in domain DNS.
    let ptr_name = public_ip
        .and_then(reverse_ipv4_name)
        .unwrap_or_else(|| "<server public IP>".into());
    let mut ptr = rec(
        "PTR",
        ptr_name,
        hostname.clone(),
        None,
        true,
        "PTR / reverse DNS for the server IP",
    );
    ptr.note = Some(
        "Set at your VPS/hosting provider panel (server > reverse DNS / rDNS), not in domain DNS. The value must be the mail hostname."
            .into(),
    );
    out.push(ptr);
    // Mailcow-style: only when a server IPv6 is known, also show the
    // optional AAAA + IPv6 PTR rows. Mail works fine without them;
    // publish all of AAAA + IPv6 PTR + SPF together or none.
    if let Some(ipv6) = server_ipv6.and_then(|v| v.trim().parse::<std::net::Ipv6Addr>().ok()) {
        let mut aaaa = rec(
            "AAAA",
            hostname.clone(),
            ipv6.to_string(),
            None,
            false,
            "Mail host IPv6 address (optional)",
        );
        aaaa.note = Some(
            "Optional. Only publish AAAA if IPv6 PTR (below) is also set and SPF covers IPv6 — a half-configured IPv6 setup hurts deliverability more than none."
                .into(),
        );
        out.push(aaaa);
        let mut ptr6 = rec(
            "PTR",
            reverse_ipv6_name(&ipv6),
            hostname.clone(),
            None,
            false,
            "PTR / reverse DNS for the server IPv6 (optional)",
        );
        ptr6.note = Some(
            "Optional. Set at your VPS/hosting provider panel (server > reverse DNS / rDNS for the IPv6 address), not in domain DNS. Needed together with AAAA + SPF for full IPv6 mail."
                .into(),
        );
        out.push(ptr6);
    }
    if dkim.is_empty() {
        out.push(rec(
            "TXT",
            format!("mailox._domainkey.{domain}"),
            "<generate a DKIM key first, then publish its record>".into(),
            None,
            true,
            "DKIM: cryptographic signature for outgoing mail",
        ));
    } else {
        for (selector, txt) in dkim {
            out.push(rec(
                "TXT",
                format!("{selector}._domainkey.{domain}"),
                txt.clone(),
                None,
                true,
                "DKIM: cryptographic signature for outgoing mail",
            ));
        }
    }
    out.push(rec(
        "TXT",
        format!("_dmarc.{domain}"),
        format!("v=DMARC1; p=quarantine; rua=mailto:dmarc@{domain}; adkim=s; aspf=s"),
        None,
        true,
        "DMARC: policy + aggregate reports to dmarc@ mailbox (auto-created with the domain)",
    ));
    out.push(rec(
        "CNAME",
        format!("autoconfig.{domain}"),
        hostname.clone(),
        None,
        false,
        "Thunderbird autoconfig for mail clients",
    ));
    out.push(rec(
        "CNAME",
        format!("autodiscover.{domain}"),
        hostname.clone(),
        None,
        false,
        "Outlook autodiscover for mail clients",
    ));
    for (service, port, purpose) in [
        ("_imaps._tcp", 993, "IMAPS service discovery"),
        ("_pop3s._tcp", 995, "POP3S service discovery"),
        ("_submission._tcp", 587, "SMTP submission service discovery"),
        ("_sieve._tcp", 4190, "ManageSieve service discovery"),
        ("_caldavs._tcp", 443, "CalDAV service discovery"),
        ("_carddavs._tcp", 443, "CardDAV service discovery"),
    ] {
        out.push(rec(
            "SRV",
            format!("{service}.{domain}"),
            format!("0 {port} {hostname}"),
            Some(0),
            false,
            purpose,
        ));
    }
    out.push(rec(
        "CNAME",
        format!("mta-sts.{domain}"),
        hostname.clone(),
        None,
        false,
        "MTA-STS policy host (TLS enforcement for inbound mail)",
    ));
    out.push(rec(
        "TXT",
        format!("_mta-sts.{domain}"),
        "v=STSv1; id=1".into(),
        None,
        false,
        "MTA-STS policy version marker",
    ));
    out.push(rec(
        "TXT",
        format!("_smtp._tls.{domain}"),
        format!("v=TLSRPTv1; rua=mailto:tlsrpt@{domain}"),
        None,
        false,
        "TLS reporting for inbound delivery problems",
    ));
    out
}

/// Compare found values against the expected record; pure for testing.
pub fn evaluate(record: &DnsRecord, found: &[String]) -> &'static str {
    if found.is_empty() {
        return "missing";
    }
    let norm = |s: &str| s.trim().trim_end_matches('.').to_ascii_lowercase();
    let expected = norm(&record.value);
    // Placeholder values cannot be verified exactly.
    if expected.starts_with('<') {
        return "ok";
    }
    let matches = found.iter().any(|f| {
        let f = norm(f);
        match record.record_type.as_str() {
            // MX found is "10 mail.example.com"; expected is the host.
            "MX" => f.split_whitespace().last().map(norm) == Some(expected.clone()),
            // SRV found is "0 0 993 host"; expected is "0 993 host".
            "SRV" => {
                let parts: Vec<&str> = f.split_whitespace().collect();
                parts.len() == 4
                    && norm(&format!("{} {} {}", parts[1], parts[2], parts[3])) == expected
            }
            // TXT: SPF/DMARC/DKIM may legitimately differ in extra tags;
            // accept when the identifying prefix and key material match.
            "TXT" => {
                if expected.starts_with("v=spf1") {
                    f.starts_with("v=spf1")
                        && f.split_whitespace().any(|t| {
                            t == "mx" || t == "a" || t.starts_with("ip4:") || t.starts_with("ip6:")
                        })
                } else if expected.starts_with("v=dmarc1") {
                    f.starts_with("v=dmarc1")
                } else if expected.starts_with("v=stsv1") {
                    // Policy id changes with the policy; any v=STSv1 id is ok.
                    f.starts_with("v=stsv1")
                } else if expected.starts_with("v=tlsrptv1") {
                    f.starts_with("v=tlsrptv1") && f.contains("rua=")
                } else if expected.starts_with("v=dkim1") {
                    let key = expected.split("p=").nth(1).unwrap_or("");
                    !key.is_empty() && f.replace(' ', "").contains(&format!("p={key}"))
                } else {
                    f == expected
                }
            }
            "AAAA" => {
                let parse = |v: &str| v.parse::<std::net::Ipv6Addr>().ok();
                parse(&f).is_some() && parse(&f) == parse(&expected)
            }
            _ => f == expected,
        }
    });
    if matches {
        "ok"
    } else {
        "mismatch"
    }
}

// --- Minimal DNS-over-UDP client (no extra dependency) --------------------

const QTYPE_A: u16 = 1;
const QTYPE_CNAME: u16 = 5;
const QTYPE_PTR: u16 = 12;
const QTYPE_MX: u16 = 15;
const QTYPE_TXT: u16 = 16;
const QTYPE_SRV: u16 = 33;
const QTYPE_AAAA: u16 = 28;

fn qtype_of(record_type: &str) -> Option<u16> {
    match record_type {
        "A" => Some(QTYPE_A),
        "CNAME" => Some(QTYPE_CNAME),
        "PTR" => Some(QTYPE_PTR),
        "MX" => Some(QTYPE_MX),
        "TXT" => Some(QTYPE_TXT),
        "SRV" => Some(QTYPE_SRV),
        "AAAA" => Some(QTYPE_AAAA),
        _ => None,
    }
}

fn build_query(id: u16, name: &str, qtype: u16) -> Vec<u8> {
    let mut buf = Vec::with_capacity(64);
    buf.extend_from_slice(&id.to_be_bytes());
    buf.extend_from_slice(&0x0100u16.to_be_bytes()); // RD
    buf.extend_from_slice(&1u16.to_be_bytes()); // QDCOUNT
    buf.extend_from_slice(&0u16.to_be_bytes());
    buf.extend_from_slice(&0u16.to_be_bytes());
    buf.extend_from_slice(&0u16.to_be_bytes());
    for label in name.trim_end_matches('.').split('.') {
        buf.push(label.len() as u8);
        buf.extend_from_slice(label.as_bytes());
    }
    buf.push(0);
    buf.extend_from_slice(&qtype.to_be_bytes());
    buf.extend_from_slice(&1u16.to_be_bytes()); // IN
    buf
}

fn read_name(buf: &[u8], mut offset: usize) -> Option<(String, usize)> {
    let mut labels = Vec::new();
    let mut jumped = false;
    let mut next = offset;
    loop {
        let len = *buf.get(offset)? as usize;
        if len == 0 {
            if !jumped {
                next = offset + 1;
            }
            break;
        }
        if len & 0xC0 == 0xC0 {
            let ptr = ((len & 0x3F) << 8) | (*buf.get(offset + 1)? as usize);
            if !jumped {
                next = offset + 2;
            }
            jumped = true;
            offset = ptr;
            continue;
        }
        let start = offset + 1;
        let end = start + len;
        labels.push(String::from_utf8_lossy(buf.get(start..end)?).into_owned());
        offset = end;
    }
    Some((labels.join("."), next))
}

/// Parse answer RDATA values from a DNS response; pure for testing.
pub fn parse_answers(buf: &[u8], qtype: u16) -> Vec<String> {
    let mut out = Vec::new();
    if buf.len() < 12 {
        return out;
    }
    let qd = u16::from_be_bytes([buf[4], buf[5]]) as usize;
    let an = u16::from_be_bytes([buf[6], buf[7]]) as usize;
    let mut offset = 12;
    for _ in 0..qd {
        match read_name(buf, offset) {
            Some((_, next)) => offset = next + 4,
            None => return out,
        }
    }
    for _ in 0..an {
        let Some((_, next)) = read_name(buf, offset) else {
            return out;
        };
        offset = next;
        if offset + 10 > buf.len() {
            return out;
        }
        let rtype = u16::from_be_bytes([buf[offset], buf[offset + 1]]);
        let rdlen = u16::from_be_bytes([buf[offset + 8], buf[offset + 9]]) as usize;
        let rdata = offset + 10;
        if rdata + rdlen > buf.len() {
            return out;
        }
        if rtype == qtype {
            let value = match qtype {
                QTYPE_A if rdlen == 4 => Some(format!(
                    "{}.{}.{}.{}",
                    buf[rdata],
                    buf[rdata + 1],
                    buf[rdata + 2],
                    buf[rdata + 3]
                )),
                QTYPE_AAAA if rdlen == 16 => {
                    let mut octets = [0u8; 16];
                    octets.copy_from_slice(&buf[rdata..rdata + 16]);
                    Some(std::net::Ipv6Addr::from(octets).to_string())
                }
                QTYPE_CNAME | QTYPE_PTR => read_name(buf, rdata).map(|(n, _)| n),
                QTYPE_MX if rdlen > 2 => {
                    let pref = u16::from_be_bytes([buf[rdata], buf[rdata + 1]]);
                    read_name(buf, rdata + 2).map(|(n, _)| format!("{pref} {n}"))
                }
                QTYPE_TXT => {
                    let mut text = String::new();
                    let mut i = rdata;
                    while i < rdata + rdlen {
                        let len = buf[i] as usize;
                        i += 1;
                        if i + len > rdata + rdlen {
                            break;
                        }
                        text.push_str(&String::from_utf8_lossy(&buf[i..i + len]));
                        i += len;
                    }
                    Some(text)
                }
                QTYPE_SRV if rdlen > 6 => {
                    let prio = u16::from_be_bytes([buf[rdata], buf[rdata + 1]]);
                    let weight = u16::from_be_bytes([buf[rdata + 2], buf[rdata + 3]]);
                    let port = u16::from_be_bytes([buf[rdata + 4], buf[rdata + 5]]);
                    read_name(buf, rdata + 6).map(|(n, _)| format!("{prio} {weight} {port} {n}"))
                }
                _ => None,
            };
            if let Some(v) = value {
                out.push(v);
            }
        }
        offset = rdata + rdlen;
    }
    out
}

async fn query_dns(name: &str, qtype: u16) -> Option<Vec<String>> {
    let id = (std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.subsec_nanos())
        & 0xFFFF) as u16;
    let packet = build_query(id, name, qtype);
    for resolver in ["1.1.1.1:53", "8.8.8.8:53"] {
        let Ok(socket) = UdpSocket::bind("0.0.0.0:0").await else {
            continue;
        };
        if socket.connect(resolver).await.is_err() {
            continue;
        }
        if socket.send(&packet).await.is_err() {
            continue;
        }
        let mut buf = vec![0u8; 4096];
        if let Ok(Ok(len)) = timeout(Duration::from_secs(3), socket.recv(&mut buf)).await {
            if len >= 2 && u16::from_be_bytes([buf[0], buf[1]]) == id {
                return Some(parse_answers(&buf[..len], qtype));
            }
        }
    }
    None
}

/// Auto-detect the server's global IPv6 (Mailcow detects externally;
/// here the egress source address toward a public IPv6 resolver).
/// Config MAILOX_SERVER_IPV6 overrides. None = hide IPv6 rows.
async fn detect_server_ipv6() -> Option<String> {
    let socket = UdpSocket::bind("[::]:0").await.ok()?;
    socket.connect("[2606:4700:4700::1111]:53").await.ok()?;
    let ip = socket.local_addr().ok()?.ip();
    match ip {
        std::net::IpAddr::V6(v6)
            if !v6.is_loopback()
                && !v6.is_unspecified()
                && !v6.is_unique_local()
                && !v6.is_unicast_link_local() =>
        {
            Some(v6.to_string())
        }
        _ => None,
    }
}

pub async fn domain_dns_records(
    admin: AuthenticatedAdmin,
    State(state): State<AppState>,
    Path(domain): Path<String>,
) -> ApiResult<Json<DnsRecordsResponse>> {
    admin.require_domain_access(&domain)?;
    let hosted = state
        .repo
        .get_domain(&domain)
        .await?
        .ok_or_else(|| MailoxError::NotFound(format!("domain '{domain}' not found")))?;
    // Reconcile dual DKIM first so an Ed25519-only domain gains its
    // RSA counterpart and both TXT records are shown for publishing.
    let dkim: Vec<(String, String)> = state
        .ensure_dual_dkim(&hosted.domain)
        .await
        .unwrap_or_default()
        .into_iter()
        .filter(|k| k.active)
        .map(|k| (k.selector, k.dns_txt_record))
        .collect();
    let hostname = state.config.server.hostname.clone();
    let public_ip = state.config.server.public_ip.clone();
    let public_ipv6 = match state.config.server.server_ipv6.clone() {
        Some(v) if v.trim().parse::<std::net::Ipv6Addr>().is_ok() => Some(v),
        _ => detect_server_ipv6().await,
    };
    let mut records = expected_records(
        &hosted.domain,
        &hostname,
        public_ip.as_deref(),
        public_ipv6.as_deref(),
        &dkim,
    );
    // Check all records concurrently.
    let checks = records.iter().map(|r| {
        let name = r.name.clone();
        let qtype = if r.name.starts_with('<') {
            None
        } else {
            qtype_of(&r.record_type)
        };
        async move {
            match qtype {
                Some(q) => query_dns(&name, q).await,
                None => None,
            }
        }
    });
    let results = futures_join_all(checks).await;
    for (record, found) in records.iter_mut().zip(results) {
        match found {
            Some(found) => {
                record.status = evaluate(record, &found).into();
                record.found = found;
            }
            None => {
                record.status = "unknown".into();
            }
        }
    }
    Ok(Json(DnsRecordsResponse {
        ptr_note: format!(
            "Set PTR/rDNS for the server IP to {hostname} at your VPS/hosting provider panel (server > reverse DNS / rDNS), not in domain DNS."
        ),
        domain: hosted.domain,
        hostname,
        public_ip,
        public_ipv6,
        records,
    }))
}

/// Tiny join-all without a futures dependency: spawn each check.
async fn futures_join_all<F>(futures: impl Iterator<Item = F>) -> Vec<Option<Vec<String>>>
where
    F: std::future::Future<Output = Option<Vec<String>>> + Send + 'static,
{
    let handles: Vec<_> = futures.map(|f| tokio::spawn(f)).collect();
    let mut out = Vec::with_capacity(handles.len());
    for h in handles {
        out.push(h.await.ok().flatten());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expected_records_cover_mailcow_set() {
        let records = expected_records(
            "tufily.com",
            "mail.tufily.com",
            Some("203.0.113.10"),
            Some("2001:db8::10"),
            &[("mailox".into(), "v=DKIM1; k=ed25519; p=ABC123".into())],
        );
        let names: Vec<&str> = records.iter().map(|r| r.name.as_str()).collect();
        assert!(names.contains(&"mail.tufily.com"));
        assert!(names.contains(&"tufily.com"));
        assert!(names.contains(&"mailox._domainkey.tufily.com"));
        assert!(names.contains(&"_dmarc.tufily.com"));
        assert!(names.contains(&"autoconfig.tufily.com"));
        assert!(names.contains(&"_imaps._tcp.tufily.com"));
        let mx = records.iter().find(|r| r.record_type == "MX").unwrap();
        assert_eq!(mx.value, "mail.tufily.com");
        assert_eq!(mx.priority, Some(10));
        let ptr = records.iter().find(|r| r.record_type == "PTR").unwrap();
        assert_eq!(ptr.name, "10.113.0.203.in-addr.arpa");
        assert_eq!(ptr.value, "mail.tufily.com");
        assert!(ptr
            .note
            .as_deref()
            .unwrap()
            .contains("VPS/hosting provider"));
        assert_eq!(evaluate(ptr, &["mail.tufily.com.".into()]), "ok");
        assert_eq!(
            evaluate(ptr, &["vmi0000000.contaboserver.net".into()]),
            "mismatch"
        );
        assert_eq!(evaluate(ptr, &[]), "missing");
        assert_eq!(reverse_ipv4_name("not-an-ip"), None);
        // IPv6 rows appear only when a server IPv6 is known, optional.
        let aaaa = records.iter().find(|r| r.record_type == "AAAA").unwrap();
        assert_eq!(aaaa.value, "2001:db8::10");
        assert!(!aaaa.required);
        assert_eq!(evaluate(aaaa, &["2001:0db8:0000::0010".into()]), "ok");
        assert_eq!(evaluate(aaaa, &["2001:db8::99".into()]), "mismatch");
        let ptr6 = records
            .iter()
            .filter(|r| r.record_type == "PTR")
            .find(|r| r.name.ends_with(".ip6.arpa"))
            .unwrap();
        assert!(!ptr6.required);
        assert_eq!(ptr6.value, "mail.tufily.com");
        let no6 = expected_records("example.com", "mail.example.com", None, None, &[]);
        assert!(no6.iter().all(|r| r.record_type != "AAAA"));
        assert!(no6.iter().all(|r| !r.name.ends_with(".ip6.arpa")));
        let helo = records
            .iter()
            .find(|r| r.record_type == "TXT" && r.name == "mail.tufily.com")
            .unwrap();
        assert_eq!(helo.value, "v=spf1 a -all");
        assert_eq!(evaluate(helo, &["v=spf1 a -all".into()]), "ok");
        assert_eq!(evaluate(helo, &[]), "missing");
    }

    #[test]
    fn expected_records_include_both_dual_dkim_txt() {
        let records = expected_records(
            "tufily.com",
            "mail.tufily.com",
            Some("203.0.113.10"),
            None,
            &[
                ("mailox".into(), "v=DKIM1; k=ed25519; p=EDKEY".into()),
                ("mailox-rsa".into(), "v=DKIM1; k=rsa; p=RSAKEY".into()),
            ],
        );
        let ed = records
            .iter()
            .find(|r| r.name == "mailox._domainkey.tufily.com")
            .expect("ed25519 DKIM TXT");
        assert!(ed.value.contains("k=ed25519"));
        let rsa = records
            .iter()
            .find(|r| r.name == "mailox-rsa._domainkey.tufily.com")
            .expect("rsa DKIM TXT");
        assert!(rsa.value.contains("k=rsa"));
        assert!(rsa.required);
    }

    #[test]
    fn evaluate_statuses() {
        let records = expected_records("example.com", "mail.example.com", None, None, &[]);
        let mx = records.iter().find(|r| r.record_type == "MX").unwrap();
        assert_eq!(evaluate(mx, &[]), "missing");
        assert_eq!(evaluate(mx, &["10 mail.example.com.".into()]), "ok");
        assert_eq!(evaluate(mx, &["10 other.example.net".into()]), "mismatch");
        let spf = records
            .iter()
            .find(|r| r.value.starts_with("v=spf1"))
            .unwrap();
        assert_eq!(evaluate(spf, &["v=spf1 mx a -all".into()]), "ok");
    }

    #[test]
    fn parse_mx_answer_with_compression() {
        // Header: id=1, flags, qd=1, an=1
        let mut buf = vec![0, 1, 0x81, 0x80, 0, 1, 0, 1, 0, 0, 0, 0];
        // Question: example.com MX IN
        buf.extend_from_slice(&[7]);
        buf.extend_from_slice(b"example");
        buf.extend_from_slice(&[3]);
        buf.extend_from_slice(b"com");
        buf.extend_from_slice(&[0, 0, 15, 0, 1]);
        // Answer: name pointer to 12, MX, IN, ttl, rdlen
        buf.extend_from_slice(&[0xC0, 0x0C, 0, 15, 0, 1, 0, 0, 0, 60]);
        let rdata: Vec<u8> = {
            let mut r = vec![0, 10, 4];
            r.extend_from_slice(b"mail");
            r.extend_from_slice(&[0xC0, 0x0C]);
            r
        };
        buf.extend_from_slice(&(rdata.len() as u16).to_be_bytes());
        buf.extend_from_slice(&rdata);
        assert_eq!(parse_answers(&buf, QTYPE_MX), vec!["10 mail.example.com"]);
    }
}
