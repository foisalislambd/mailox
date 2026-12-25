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
}

#[derive(Debug, Serialize)]
pub struct DnsRecordsResponse {
    pub domain: String,
    pub hostname: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub public_ip: Option<String>,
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
    }
}

/// Build the expected record set for `domain` served by `hostname`.
/// `dkim` is (selector, dns_txt_record) pairs of active keys.
pub fn expected_records(
    domain: &str,
    hostname: &str,
    public_ip: Option<&str>,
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
        "DMARC: policy + reports for spoofed mail",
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
                    f.starts_with("v=spf1") && f.contains("mx")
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
const QTYPE_MX: u16 = 15;
const QTYPE_TXT: u16 = 16;
const QTYPE_SRV: u16 = 33;

fn qtype_of(record_type: &str) -> Option<u16> {
    match record_type {
        "A" => Some(QTYPE_A),
        "CNAME" => Some(QTYPE_CNAME),
        "MX" => Some(QTYPE_MX),
        "TXT" => Some(QTYPE_TXT),
        "SRV" => Some(QTYPE_SRV),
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
                QTYPE_CNAME => read_name(buf, rdata).map(|(n, _)| n),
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
        .map(|d| d.subsec_nanos())
        .unwrap_or(0)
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
    let dkim: Vec<(String, String)> = state
        .repo
        .list_dkim_keys(&hosted.domain)
        .await
        .unwrap_or_default()
        .into_iter()
        .filter(|k| k.active)
        .map(|k| (k.selector, k.dns_txt_record))
        .collect();
    let hostname = state.config.server.hostname.clone();
    let public_ip = state.config.server.public_ip.clone();
    let mut records = expected_records(&hosted.domain, &hostname, public_ip.as_deref(), &dkim);
    // Check all records concurrently.
    let checks = records.iter().map(|r| {
        let name = r.name.clone();
        let qtype = qtype_of(&r.record_type);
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
            "Set PTR/rDNS for the server IP to {hostname} in the VPS provider panel (not in domain DNS)."
        ),
        domain: hosted.domain,
        hostname,
        public_ip,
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
    }

    #[test]
    fn evaluate_statuses() {
        let records = expected_records("example.com", "mail.example.com", None, &[]);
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
