//! ARC sealing (RFC 8617) and SRS rewriting for forwarded mail.
//!
//! Mailox is the control plane; the SMTP data path lives in mxwire/
//! mxshield. This module implements the actual cryptography and rewriting
//! in mailox so engines have one tested contract to call (see
//! `docs/ENGINE-CONTRACT-ARC-SRS-GUARD.md`): when mxwire forwards a message
//! to an external recipient it rewrites the envelope sender with
//! [`srs_rewrite`], and when mxshield/mxwire re-injects authenticated mail
//! it seals with [`arc_seal`]. Bounces to an SRS address are validated and
//! unwrapped with [`srs_reverse`].

use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::{DateTime, Utc};
use ed25519_dalek::{Signer as _, SigningKey as EdSigningKey};
use hmac::{Hmac, Mac};
use rsa::{pkcs1v15::Pkcs1v15Sign, PrivateKey};
use sha2::{Digest, Sha256};

use crate::core::error::{MailoxError, Result};

type HmacSha256 = Hmac<Sha256>;

fn validation(msg: impl Into<String>) -> MailoxError {
    MailoxError::Validation(msg.into())
}

// --- SRS (Sender Rewriting Scheme) ---

/// SRS addresses are valid for this many days (timestamp granularity).
pub const SRS_MAX_AGE_DAYS: i64 = 21;

fn srs_hash(
    secret: &str,
    timestamp_days: i64,
    original_domain: &str,
    original_local: &str,
) -> String {
    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC key");
    mac.update(format!("{timestamp_days}:{original_domain}:{original_local}").as_bytes());
    let digest = mac.finalize().into_bytes();
    B64URL.encode(&digest[..8])
}

/// Rewrite `local@domain` as `SRS0=<hash>=<ts>=<domain>=<local>@<srs_domain>`
/// so SPF checks at the next hop pass against the forwarder's domain and
/// bounces route back here for unwrapping.
pub fn srs_rewrite(
    original_sender: &str,
    srs_domain: &str,
    secret: &str,
    now: DateTime<Utc>,
) -> Result<String> {
    let (local, domain) = original_sender
        .trim()
        .rsplit_once('@')
        .ok_or_else(|| validation("SRS sender must be an email address"))?;
    if local.is_empty() || domain.is_empty() || secret.is_empty() {
        return Err(validation("SRS sender/secret must not be empty"));
    }
    if local.to_ascii_uppercase().starts_with("SRS0=") {
        // Already rewritten by us/another hop: keep as-is to avoid nesting.
        return Ok(original_sender.trim().to_ascii_lowercase());
    }
    let ts = now.timestamp().div_euclid(86_400);
    let hash = srs_hash(secret, ts, &domain.to_ascii_lowercase(), local);
    Ok(format!(
        "SRS0={hash}={ts}={}={local}@{}",
        domain.to_ascii_lowercase(),
        srs_domain.trim().to_ascii_lowercase()
    ))
}

/// Validate an SRS address and recover the original sender. Returns
/// `Ok(None)` for non-SRS addresses, `Err` for forged/expired SRS ones.
pub fn srs_reverse(srs_address: &str, secret: &str, now: DateTime<Utc>) -> Result<Option<String>> {
    // Do not lowercase the whole address: the SRS hash is case-sensitive
    // base64url. Only the SRS0 tag and domains are case-insensitive.
    let addr = srs_address.trim();
    let Some((local, _domain)) = addr.rsplit_once('@') else {
        return Ok(None);
    };
    let Some(rest) = local
        .get(..5)
        .filter(|p| p.eq_ignore_ascii_case("SRS0="))
        .map(|_| &local[5..])
    else {
        return Ok(None);
    };
    let parts: Vec<&str> = rest.splitn(4, '=').collect();
    if parts.len() != 4 {
        return Err(validation("malformed SRS address"));
    }
    let (hash, ts_raw, orig_domain, orig_local) = (parts[0], parts[1], parts[2], parts[3]);
    let ts: i64 = ts_raw
        .parse()
        .map_err(|_| validation("malformed SRS timestamp"))?;
    let today = now.timestamp().div_euclid(86_400);
    if ts > today || today - ts > SRS_MAX_AGE_DAYS {
        return Err(MailoxError::Unauthorized("SRS address expired".into()));
    }
    let orig_domain = &orig_domain.to_ascii_lowercase();
    let expected = srs_hash(secret, ts, orig_domain, orig_local);
    if expected != hash {
        return Err(MailoxError::Unauthorized(
            "SRS hash mismatch (forged bounce)".into(),
        ));
    }
    Ok(Some(format!("{orig_local}@{orig_domain}")))
}

// --- ARC (RFC 8617) ---

/// Signing key for ARC/DKIM-style header signing.
pub enum ArcSigningKey {
    Ed25519(Box<EdSigningKey>),
    Rsa(Box<PrivateKey>),
}

impl ArcSigningKey {
    fn algorithm(&self) -> &'static str {
        match self {
            Self::Ed25519(_) => "ed25519-sha256",
            Self::Rsa(_) => "rsa-sha256",
        }
    }
    fn sign(&self, data: &[u8]) -> Result<Vec<u8>> {
        match self {
            Self::Ed25519(key) => Ok(key.sign(data).to_bytes().to_vec()),
            Self::Rsa(key) => {
                let hashed = Sha256::digest(data);
                key.sign(Pkcs1v15Sign::new::<rsa::sha2::Sha256>(), &hashed)
                    .map_err(|e| MailoxError::Internal(format!("ARC RSA sign failed: {e}")))
            }
        }
    }
}

/// Relaxed header canonicalization (RFC 6376 §3.4.2): lowercase name,
/// unfold, collapse WSP runs to one space, trim.
pub fn canonicalize_header_relaxed(name: &str, value: &str) -> String {
    let unfolded = value.replace("\r\n", "").replace('\n', "");
    let mut collapsed = String::with_capacity(unfolded.len());
    let mut last_was_space = false;
    for ch in unfolded.trim().chars() {
        if ch == ' ' || ch == '\t' {
            if !last_was_space {
                collapsed.push(' ');
            }
            last_was_space = true;
        } else {
            collapsed.push(ch);
            last_was_space = false;
        }
    }
    format!("{}:{}", name.trim().to_ascii_lowercase(), collapsed.trim())
}

/// Relaxed body canonicalization (RFC 6376 §3.4.4) + SHA-256, base64.
pub fn body_hash_relaxed(body: &[u8]) -> String {
    let text = String::from_utf8_lossy(body);
    let mut lines: Vec<String> = text
        .replace("\r\n", "\n")
        .split('\n')
        .map(|line| {
            let mut collapsed = String::new();
            let mut last_was_space = false;
            for ch in line.trim_end().chars() {
                if ch == ' ' || ch == '\t' {
                    if !last_was_space {
                        collapsed.push(' ');
                    }
                    last_was_space = true;
                } else {
                    collapsed.push(ch);
                    last_was_space = false;
                }
            }
            collapsed.trim_end().to_string()
        })
        .collect();
    while lines.last().is_some_and(std::string::String::is_empty) {
        lines.pop();
    }
    let canonical = if lines.is_empty() {
        String::new()
    } else {
        format!("{}\r\n", lines.join("\r\n"))
    };
    base64::engine::general_purpose::STANDARD.encode(Sha256::digest(canonical.as_bytes()))
}

/// Parse RFC 5322 headers (name, unfolded value) and body from a raw message.
pub fn split_message(raw: &[u8]) -> (Vec<(String, String)>, Vec<u8>) {
    let text = String::from_utf8_lossy(raw).replace("\r\n", "\n");
    let (head, body) = match text.split_once("\n\n") {
        Some((h, b)) => (h.to_string(), b.as_bytes().to_vec()),
        None => (text.clone(), Vec::new()),
    };
    let mut headers: Vec<(String, String)> = Vec::new();
    for line in head.lines() {
        if (line.starts_with(' ') || line.starts_with('\t')) && !headers.is_empty() {
            let last = headers.last_mut().expect("non-empty");
            last.1.push(' ');
            last.1.push_str(line.trim());
        } else if let Some((name, value)) = line.split_once(':') {
            headers.push((name.trim().to_string(), value.trim().to_string()));
        }
    }
    (headers, body)
}

fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .rev()
        .find(|(n, _)| n.eq_ignore_ascii_case(name))
        .map(|(_, v)| v.as_str())
}

/// Count existing ARC sets (max `i=` instance) in the message.
pub fn arc_instance_count(headers: &[(String, String)]) -> u32 {
    let mut max = 0;
    for (name, value) in headers {
        if name.eq_ignore_ascii_case("ARC-Seal") {
            for tag in value.split(';') {
                if let Some(v) = tag.trim().strip_prefix("i=") {
                    if let Ok(n) = v.trim().parse::<u32>() {
                        max = max.max(n);
                    }
                }
            }
        }
    }
    max
}

/// Produce the three ARC headers (AAR, AMS, AS) for the next instance,
/// ready to prepend to the message. `auth_results` is the value after
/// `i=N; ` for ARC-Authentication-Results (e.g.
/// `mail.example.com; spf=pass smtp.mailfrom=…; dkim=pass header.d=…`).
#[allow(clippy::too_many_arguments)]
pub fn arc_seal(
    raw_message: &[u8],
    auth_results: &str,
    domain: &str,
    selector: &str,
    key: &ArcSigningKey,
    cv: &str,
) -> Result<Vec<String>> {
    let (headers, body) = split_message(raw_message);
    let instance = arc_instance_count(&headers) + 1;
    if instance > 50 {
        return Err(validation("ARC chain too long (max 50 instances)"));
    }
    let cv = match cv {
        "pass" | "fail" | "none" => cv,
        _ => return Err(validation("ARC cv must be pass, fail, or none")),
    };
    if instance == 1 && cv != "none" {
        return Err(validation("first ARC instance must have cv=none"));
    }

    let aar_value = format!("i={instance}; {auth_results}");
    let signed_headers = ["from", "to", "subject", "date", "message-id"];
    let present: Vec<&str> = signed_headers
        .into_iter()
        .filter(|h| header_value(&headers, h).is_some())
        .collect();
    if !present.contains(&"from") {
        return Err(validation("cannot ARC-seal a message without From header"));
    }
    let bh = body_hash_relaxed(&body);
    let ams_base = format!(
        "i={instance}; a={}; c=relaxed/relaxed; d={domain}; s={selector}; h={}; bh={bh}; b=",
        key.algorithm(),
        present.join(":")
    );

    // AMS signature covers the signed headers + AAR + AMS header itself (b= empty).
    let mut ams_signed = String::new();
    for h in &present {
        ams_signed.push_str(&canonicalize_header_relaxed(
            h,
            header_value(&headers, h).unwrap_or(""),
        ));
        ams_signed.push_str("\r\n");
    }
    ams_signed.push_str(&canonicalize_header_relaxed(
        "ARC-Authentication-Results",
        &aar_value,
    ));
    ams_signed.push_str("\r\n");
    ams_signed.push_str(&canonicalize_header_relaxed(
        "ARC-Message-Signature",
        &ams_base,
    ));
    let ams_sig =
        base64::engine::general_purpose::STANDARD.encode(key.sign(ams_signed.as_bytes())?);
    let ams_value = format!("{ams_base}{ams_sig}");

    // AS signature covers all prior ARC headers (instance order) + this
    // set's AAR/AMS + the seal header itself (b= empty), per RFC 8617 §5.1.1.
    let seal_base = format!(
        "i={instance}; a={}; cv={cv}; d={domain}; s={selector}; b=",
        key.algorithm()
    );
    let mut seal_signed_data = String::new();
    for prior in 1..instance {
        for name in [
            "ARC-Authentication-Results",
            "ARC-Message-Signature",
            "ARC-Seal",
        ] {
            if let Some(value) = headers.iter().find(|(n, v)| {
                n.eq_ignore_ascii_case(name)
                    && v.split(';').any(|t| t.trim() == format!("i={prior}"))
            }) {
                seal_signed_data.push_str(&canonicalize_header_relaxed(name, &value.1));
                seal_signed_data.push_str("\r\n");
            }
        }
    }
    seal_signed_data.push_str(&canonicalize_header_relaxed(
        "ARC-Authentication-Results",
        &aar_value,
    ));
    seal_signed_data.push_str("\r\n");
    seal_signed_data.push_str(&canonicalize_header_relaxed(
        "ARC-Message-Signature",
        &ams_value,
    ));
    seal_signed_data.push_str("\r\n");
    seal_signed_data.push_str(&canonicalize_header_relaxed("ARC-Seal", &seal_base));
    let seal_signature =
        base64::engine::general_purpose::STANDARD.encode(key.sign(seal_signed_data.as_bytes())?);
    let seal_value = format!("{seal_base}{seal_signature}");

    Ok(vec![
        format!("ARC-Authentication-Results: {aar_value}"),
        format!("ARC-Message-Signature: {ams_value}"),
        format!("ARC-Seal: {seal_value}"),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Verifier as _, VerifyingKey};

    #[test]
    fn srs_roundtrip_and_forgery_rejected() {
        let now = Utc::now();
        let rewritten = srs_rewrite("alice@sender.example", "mail.example.com", "s3cret", now)
            .expect("rewrite");
        assert!(rewritten.starts_with("SRS0="));
        assert!(rewritten.ends_with("@mail.example.com"));
        let back = srs_reverse(&rewritten, "s3cret", now)
            .expect("reverse")
            .expect("is SRS");
        assert_eq!(back, "alice@sender.example");
        // Forged hash and wrong secret are rejected; plain addresses pass through.
        let forged = rewritten.replacen("SRS0=", "SRS0=AAAA", 1);
        assert!(srs_reverse(&forged, "s3cret", now).is_err());
        assert!(srs_reverse(&rewritten, "wrong-secret", now).is_err());
        assert_eq!(
            srs_reverse("bob@example.com", "s3cret", now).expect("plain"),
            None
        );
        // Expired (>21 days) rejected.
        let old = now - chrono::Duration::days(30);
        let stale = srs_rewrite("alice@sender.example", "mail.example.com", "s3cret", old)
            .expect("old rewrite");
        assert!(srs_reverse(&stale, "s3cret", now).is_err());
    }

    #[test]
    fn arc_seal_produces_verifiable_ed25519_chain() {
        let raw = b"From: Alice <alice@sender.example>\r\nTo: bob@example.com\r\nSubject: Hi  there\r\nDate: Fri, 25 Dec 2026 10:00:00 +0000\r\nMessage-ID: <1@sender.example>\r\n\r\nHello\r\nWorld\r\n";
        let sk = EdSigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng));
        let vk: VerifyingKey = sk.verifying_key();
        let headers = arc_seal(
            raw,
            "mail.example.com; spf=pass smtp.mailfrom=sender.example; dkim=pass header.d=sender.example",
            "example.com",
            "arc",
            &ArcSigningKey::Ed25519(Box::new(sk)),
            "none",
        )
        .expect("seal");
        assert_eq!(headers.len(), 3);
        assert!(headers[0].starts_with("ARC-Authentication-Results: i=1;"));
        assert!(headers[1].contains("a=ed25519-sha256"));
        assert!(headers[2].contains("cv=none"));

        // Verify the ARC-Seal signature independently.
        let (parsed, _body) = split_message(
            format!(
                "{}\r\n{}",
                headers.join("\r\n"),
                String::from_utf8_lossy(raw)
            )
            .as_bytes(),
        );
        assert_eq!(arc_instance_count(&parsed), 1);
        let seal = header_value(&parsed, "ARC-Seal").expect("seal");
        let (seal_base, seal_sig_b64) = seal.rsplit_once("b=").expect("b tag");
        let seal_base = format!("{seal_base}b=");
        let mut signed = String::new();
        signed.push_str(&canonicalize_header_relaxed(
            "ARC-Authentication-Results",
            header_value(&parsed, "ARC-Authentication-Results").expect("aar"),
        ));
        signed.push_str("\r\n");
        signed.push_str(&canonicalize_header_relaxed(
            "ARC-Message-Signature",
            header_value(&parsed, "ARC-Message-Signature").expect("ams"),
        ));
        signed.push_str("\r\n");
        signed.push_str(&canonicalize_header_relaxed("ARC-Seal", &seal_base));
        let sig_bytes = base64::engine::general_purpose::STANDARD
            .decode(seal_sig_b64.trim())
            .expect("sig b64");
        let sig = ed25519_dalek::Signature::from_bytes(
            &<[u8; 64]>::try_from(sig_bytes.as_slice()).expect("64 bytes"),
        );
        vk.verify(signed.as_bytes(), &sig).expect("seal verifies");

        // Second hop increments instance and requires cv != none handling.
        let sealed_once = format!(
            "{}\r\n{}",
            headers.join("\r\n"),
            String::from_utf8_lossy(raw)
        );
        let sk2 = EdSigningKey::generate(&mut rsa::rand_core::UnwrapErr(getrandom::SysRng));
        let headers2 = arc_seal(
            sealed_once.as_bytes(),
            "mx2.example.com; arc=pass",
            "example.com",
            "arc",
            &ArcSigningKey::Ed25519(Box::new(sk2)),
            "pass",
        )
        .expect("second seal");
        assert!(headers2[0].contains("i=2;"));
        assert!(headers2[2].contains("cv=pass"));
    }
}
