//! Minimal LDAPv3 client for external-IdP login (simple bind + search).
//!
//! Implemented directly over BER (RFC 4511) so no extra dependency is
//! needed: service-account search then user bind, or direct
//! user-DN-template bind. Supports `ldap://` and `ldaps://` (TLS with
//! an operator-supplied CA bundle; no public roots are bundled).
//! StartTLS, SASL, referrals, and paging are intentionally out of
//! scope and documented as such in `docs/identity.md`.

use std::collections::BTreeMap;
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

use crate::core::{
    config::LdapConfig,
    error::{MailoxError, Result},
};

/// Identity resolved from an external directory / IdP.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExternalIdentity {
    pub email: String,
    pub display_name: String,
    pub groups: Vec<String>,
    /// LDAP DN or OIDC subject, for audit logs.
    pub subject: String,
}

// ---------------------------------------------------------------- BER

fn encode_length(len: usize, out: &mut Vec<u8>) {
    if len < 0x80 {
        out.push(len as u8);
    } else {
        let bytes = len.to_be_bytes();
        let first = bytes
            .iter()
            .position(|b| *b != 0)
            .unwrap_or(bytes.len() - 1);
        let significant = &bytes[first..];
        out.push(0x80 | significant.len() as u8);
        out.extend_from_slice(significant);
    }
}

fn tlv(tag: u8, content: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(content.len() + 4);
    out.push(tag);
    encode_length(content.len(), &mut out);
    out.extend_from_slice(content);
    out
}

fn integer(value: i64) -> Vec<u8> {
    let bytes = value.to_be_bytes();
    let mut first = 0;
    while first < bytes.len() - 1
        && ((bytes[first] == 0 && bytes[first + 1] & 0x80 == 0)
            || (bytes[first] == 0xff && bytes[first + 1] & 0x80 != 0))
    {
        first += 1;
    }
    tlv(0x02, &bytes[first..])
}

fn enumerated(value: i64) -> Vec<u8> {
    let mut enc = integer(value);
    enc[0] = 0x0a;
    enc
}

fn octet_string(value: &str) -> Vec<u8> {
    tlv(0x04, value.as_bytes())
}

fn boolean(value: bool) -> Vec<u8> {
    tlv(0x01, &[if value { 0xff } else { 0x00 }])
}

/// One decoded BER element.
#[derive(Debug, Clone)]
pub struct BerElement {
    pub tag: u8,
    pub content: Vec<u8>,
}

impl BerElement {
    /// Decode child elements (for constructed types).
    pub fn children(&self) -> Result<Vec<BerElement>> {
        let mut out = Vec::new();
        let mut rest = &self.content[..];
        while !rest.is_empty() {
            let (elem, consumed) = decode_one(rest)?;
            out.push(elem);
            rest = &rest[consumed..];
        }
        Ok(out)
    }

    pub fn as_int(&self) -> i64 {
        let mut value: i64 = if self.content.first().is_some_and(|b| b & 0x80 != 0) {
            -1
        } else {
            0
        };
        for b in &self.content {
            value = (value << 8) | i64::from(*b);
        }
        value
    }

    pub fn as_str(&self) -> String {
        String::from_utf8_lossy(&self.content).to_string()
    }
}

/// Decode one BER element from the front of `buf`; returns the element
/// and bytes consumed. Errors on truncation/indefinite length.
pub fn decode_one(buf: &[u8]) -> Result<(BerElement, usize)> {
    if buf.len() < 2 {
        return Err(MailoxError::Internal("LDAP BER truncated".into()));
    }
    let tag = buf[0];
    let first_len = buf[1];
    let (len, header) = if first_len & 0x80 == 0 {
        (usize::from(first_len), 2)
    } else {
        let n = usize::from(first_len & 0x7f);
        if n == 0 || n > 4 || buf.len() < 2 + n {
            return Err(MailoxError::Internal("LDAP BER bad length".into()));
        }
        let mut len = 0usize;
        for b in &buf[2..2 + n] {
            len = (len << 8) | usize::from(*b);
        }
        (len, 2 + n)
    };
    if buf.len() < header + len {
        return Err(MailoxError::Internal("LDAP BER truncated value".into()));
    }
    Ok((
        BerElement {
            tag,
            content: buf[header..header + len].to_vec(),
        },
        header + len,
    ))
}

// ------------------------------------------------------------- filter

/// RFC 4515-escape a value substituted into a search filter.
pub fn escape_filter_value(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '*' => out.push_str("\\2a"),
            '(' => out.push_str("\\28"),
            ')' => out.push_str("\\29"),
            '\\' => out.push_str("\\5c"),
            '\0' => out.push_str("\\00"),
            _ => out.push(ch),
        }
    }
    out
}

/// RFC 4514-escape a value substituted into a DN template.
pub fn escape_dn_value(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for (i, ch) in value.chars().enumerate() {
        match ch {
            ',' | '=' | '+' | '<' | '>' | '#' | ';' | '\\' | '"' => {
                out.push('\\');
                out.push(ch);
            }
            ' ' if i == 0 || i + 1 == value.chars().count() => out.push_str("\\ "),
            '\0' => out.push_str("\\00"),
            _ => out.push(ch),
        }
    }
    out
}

/// Parse an LDAP search filter string into BER. Supports `&`, `|`,
/// `!`, equality, presence (`attr=*`), and substrings (`attr=a*b*`).
pub fn encode_filter(filter: &str) -> Result<Vec<u8>> {
    let filter = filter.trim();
    let mut pos = 0usize;
    let encoded = parse_filter(filter.as_bytes(), &mut pos)?;
    if pos != filter.len() {
        return Err(MailoxError::Validation(format!(
            "trailing characters in LDAP filter '{filter}'"
        )));
    }
    Ok(encoded)
}

fn parse_filter(buf: &[u8], pos: &mut usize) -> Result<Vec<u8>> {
    let bad = || MailoxError::Validation("invalid LDAP search filter".into());
    if *pos >= buf.len() || buf[*pos] != b'(' {
        return Err(bad());
    }
    *pos += 1;
    if *pos >= buf.len() {
        return Err(bad());
    }
    match buf[*pos] {
        b'&' | b'|' => {
            let tag = if buf[*pos] == b'&' { 0xa0 } else { 0xa1 };
            *pos += 1;
            let mut inner = Vec::new();
            let mut count = 0;
            while *pos < buf.len() && buf[*pos] == b'(' {
                inner.extend(parse_filter(buf, pos)?);
                count += 1;
            }
            if count == 0 || *pos >= buf.len() || buf[*pos] != b')' {
                return Err(bad());
            }
            *pos += 1;
            Ok(tlv(tag, &inner))
        }
        b'!' => {
            *pos += 1;
            let inner = parse_filter(buf, pos)?;
            if *pos >= buf.len() || buf[*pos] != b')' {
                return Err(bad());
            }
            *pos += 1;
            Ok(tlv(0xa2, &inner))
        }
        _ => {
            let start = *pos;
            while *pos < buf.len() && buf[*pos] != b')' {
                *pos += 1;
            }
            if *pos >= buf.len() {
                return Err(bad());
            }
            let item = std::str::from_utf8(&buf[start..*pos]).map_err(|_| bad())?;
            *pos += 1;
            let (attr, value) = item.split_once('=').ok_or_else(bad)?;
            let attr = attr.trim();
            if attr.is_empty() {
                return Err(bad());
            }
            if value == "*" {
                return Ok(tlv(0x87, attr.as_bytes())); // present
            }
            if value.contains('*') {
                // substrings [3]
                let parts: Vec<&str> = value.split('*').collect();
                let mut inner = octet_string(attr);
                let mut seq = Vec::new();
                for (idx, part) in parts.iter().enumerate() {
                    if part.is_empty() {
                        continue;
                    }
                    let tag = if idx == 0 {
                        0x80 // initial
                    } else if idx + 1 == parts.len() {
                        0x82 // final
                    } else {
                        0x81 // any
                    };
                    seq.extend(tlv(tag, unescape_filter_value(part).as_bytes()));
                }
                inner.extend(tlv(0x30, &seq));
                return Ok(tlv(0xa4, &inner));
            }
            let mut inner = octet_string(attr);
            inner.extend(octet_string(&unescape_filter_value(value)));
            Ok(tlv(0xa3, &inner)) // equalityMatch
        }
    }
}

fn unescape_filter_value(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'\\' && i + 2 < bytes.len() {
            if let Ok(byte) = u8::from_str_radix(&value[i + 1..i + 3], 16) {
                out.push(byte);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

// ------------------------------------------------------------ client

trait AsyncStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> AsyncStream for T {}
type BoxStream = Box<dyn AsyncStream>;

struct LdapConnection {
    stream: BoxStream,
    next_id: i64,
    buf: Vec<u8>,
}

impl LdapConnection {
    async fn send(&mut self, op: &[u8]) -> Result<i64> {
        let id = self.next_id;
        self.next_id += 1;
        let mut body = integer(id);
        body.extend_from_slice(op);
        let msg = tlv(0x30, &body);
        self.stream
            .write_all(&msg)
            .await
            .map_err(|e| MailoxError::Internal(format!("LDAP write failed: {e}")))?;
        Ok(id)
    }

    async fn recv(&mut self) -> Result<(i64, BerElement)> {
        loop {
            if !self.buf.is_empty() {
                if let Ok((elem, consumed)) = decode_one(&self.buf) {
                    self.buf.drain(..consumed);
                    let children = elem.children()?;
                    if children.len() < 2 {
                        return Err(MailoxError::Internal("LDAP malformed message".into()));
                    }
                    return Ok((children[0].as_int(), children[1].clone()));
                }
            }
            let mut chunk = [0u8; 8192];
            let n = self
                .stream
                .read(&mut chunk)
                .await
                .map_err(|e| MailoxError::Internal(format!("LDAP read failed: {e}")))?;
            if n == 0 {
                return Err(MailoxError::Internal("LDAP connection closed".into()));
            }
            self.buf.extend_from_slice(&chunk[..n]);
            if self.buf.len() > 8 * 1024 * 1024 {
                return Err(MailoxError::Internal("LDAP response too large".into()));
            }
        }
    }

    async fn bind(&mut self, dn: &str, password: &str) -> Result<()> {
        let mut body = integer(3);
        body.extend(octet_string(dn));
        body.extend(tlv(0x80, password.as_bytes())); // simple auth
        let id = self.send(&tlv(0x60, &body)).await?;
        let (resp_id, op) = self.recv().await?;
        if resp_id != id || op.tag != 0x61 {
            return Err(MailoxError::Internal(
                "LDAP unexpected bind response".into(),
            ));
        }
        let code = result_code(&op)?;
        if code != 0 {
            return Err(MailoxError::Unauthorized(format!(
                "LDAP bind failed (result {code})"
            )));
        }
        Ok(())
    }

    /// Search; returns entries as (dn, attributes).
    async fn search(
        &mut self,
        base_dn: &str,
        scope: i64,
        filter: &str,
        attrs: &[&str],
    ) -> Result<Vec<(String, BTreeMap<String, Vec<String>>)>> {
        let mut body = octet_string(base_dn);
        body.extend(enumerated(scope));
        body.extend(enumerated(0)); // derefAliases: never
        body.extend(integer(10)); // sizeLimit
        body.extend(integer(10)); // timeLimit
        body.extend(boolean(false)); // typesOnly
        body.extend(encode_filter(filter)?);
        let mut attr_seq = Vec::new();
        for attr in attrs {
            attr_seq.extend(octet_string(attr));
        }
        body.extend(tlv(0x30, &attr_seq));
        let id = self.send(&tlv(0x63, &body)).await?;
        let mut entries = Vec::new();
        loop {
            let (resp_id, op) = self.recv().await?;
            if resp_id != id {
                continue;
            }
            match op.tag {
                0x64 => {
                    // SearchResultEntry
                    let children = op.children()?;
                    if children.len() < 2 {
                        continue;
                    }
                    let dn = children[0].as_str();
                    let mut map: BTreeMap<String, Vec<String>> = BTreeMap::new();
                    for attr in children[1].children()? {
                        let parts = attr.children()?;
                        if parts.len() < 2 {
                            continue;
                        }
                        let name = parts[0].as_str().to_ascii_lowercase();
                        let values = parts[1]
                            .children()?
                            .iter()
                            .map(BerElement::as_str)
                            .collect();
                        map.insert(name, values);
                    }
                    entries.push((dn, map));
                }
                0x65 => {
                    // SearchResultDone
                    let code = result_code(&op)?;
                    if code != 0 {
                        return Err(MailoxError::Internal(format!(
                            "LDAP search failed (result {code})"
                        )));
                    }
                    return Ok(entries);
                }
                0x73 => {} // SearchResultReference: ignore (no referral chasing)
                other => {
                    return Err(MailoxError::Internal(format!(
                        "LDAP unexpected search response tag {other:#x}"
                    )))
                }
            }
        }
    }
}

fn result_code(op: &BerElement) -> Result<i64> {
    let children = op.children()?;
    children
        .first()
        .map(BerElement::as_int)
        .ok_or_else(|| MailoxError::Internal("LDAP result missing code".into()))
}

async fn connect(cfg: &LdapConfig) -> Result<LdapConnection> {
    let url = cfg.url.trim();
    let (tls, rest) = if let Some(rest) = url.strip_prefix("ldaps://") {
        (true, rest)
    } else if let Some(rest) = url.strip_prefix("ldap://") {
        (false, rest)
    } else {
        return Err(MailoxError::Config(
            "identity.ldap.url must start with ldap:// or ldaps://".into(),
        ));
    };
    let authority = rest.split('/').next().unwrap_or(rest);
    let (host, port) = match authority.rsplit_once(':') {
        Some((h, p)) if p.chars().all(|c| c.is_ascii_digit()) && !p.is_empty() => {
            (h.to_string(), p.parse::<u16>().unwrap_or(389))
        }
        _ => (authority.to_string(), if tls { 636 } else { 389 }),
    };
    let timeout = Duration::from_secs(cfg.timeout_secs.max(1));
    let tcp = tokio::time::timeout(
        timeout,
        tokio::net::TcpStream::connect((host.as_str(), port)),
    )
    .await
    .map_err(|_| MailoxError::Internal("LDAP connect timed out".into()))?
    .map_err(|e| MailoxError::Internal(format!("LDAP connect failed: {e}")))?;
    let stream: BoxStream = if tls {
        let ca_path = cfg.ca_cert_path.as_ref().ok_or_else(|| {
            MailoxError::Config("identity.ldap.ca_cert_path required for ldaps://".into())
        })?;
        let ca_pem = std::fs::read(ca_path)
            .map_err(|e| MailoxError::Config(format!("cannot read LDAP CA bundle: {e}")))?;
        let mut roots = rustls::RootCertStore::empty();
        let mut reader = std::io::BufReader::new(&ca_pem[..]);
        for cert in rustls_pemfile::certs(&mut reader) {
            let cert =
                cert.map_err(|e| MailoxError::Config(format!("invalid LDAP CA PEM: {e}")))?;
            roots
                .add(cert)
                .map_err(|e| MailoxError::Config(format!("invalid LDAP CA cert: {e}")))?;
        }
        #[allow(deprecated)]
        let provider = Arc::new(rustls::crypto::ring::default_provider());
        let client_cfg = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| MailoxError::Internal(format!("LDAP TLS setup: {e}")))?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let connector = tokio_rustls::TlsConnector::from(Arc::new(client_cfg));
        let server_name = rustls::pki_types::ServerName::try_from(host.clone())
            .map_err(|_| MailoxError::Config(format!("invalid LDAP host '{host}'")))?;
        let tls_stream = tokio::time::timeout(timeout, connector.connect(server_name, tcp))
            .await
            .map_err(|_| MailoxError::Internal("LDAP TLS handshake timed out".into()))?
            .map_err(|e| MailoxError::Internal(format!("LDAP TLS handshake failed: {e}")))?;
        Box::new(tls_stream)
    } else {
        Box::new(tcp)
    };
    Ok(LdapConnection {
        stream,
        next_id: 1,
        buf: Vec::new(),
    })
}

fn identity_from_entry(
    cfg: &LdapConfig,
    username: &str,
    dn: &str,
    attrs: &BTreeMap<String, Vec<String>>,
) -> Result<ExternalIdentity> {
    let get = |name: &str| {
        attrs
            .get(&name.to_ascii_lowercase())
            .and_then(|v| v.first())
            .cloned()
    };
    let email = get(&cfg.email_attribute)
        .or_else(|| username.contains('@').then(|| username.to_string()))
        .ok_or_else(|| {
            MailoxError::Unauthorized(
                "LDAP entry has no email attribute and login name is not an email address".into(),
            )
        })?
        .trim()
        .to_ascii_lowercase();
    Ok(ExternalIdentity {
        email,
        display_name: get(&cfg.name_attribute).unwrap_or_default(),
        groups: attrs
            .get(&cfg.group_attribute.to_ascii_lowercase())
            .cloned()
            .unwrap_or_default(),
        subject: dn.to_string(),
    })
}

/// Authenticate `username`/`password` against the configured directory.
/// Empty passwords are rejected before any bind (LDAP "unauthenticated
/// bind" would otherwise succeed on some servers).
pub async fn authenticate(
    cfg: &LdapConfig,
    username: &str,
    password: &str,
) -> Result<ExternalIdentity> {
    if username.trim().is_empty() || password.is_empty() {
        return Err(MailoxError::Unauthorized(
            "username and password required".into(),
        ));
    }
    let timeout = Duration::from_secs(cfg.timeout_secs.max(1));
    let work = authenticate_inner(cfg, username.trim(), password);
    tokio::time::timeout(timeout * 3, work)
        .await
        .map_err(|_| MailoxError::Internal("LDAP authentication timed out".into()))?
}

async fn authenticate_inner(
    cfg: &LdapConfig,
    username: &str,
    password: &str,
) -> Result<ExternalIdentity> {
    let attrs: Vec<&str> = vec![
        cfg.email_attribute.as_str(),
        cfg.name_attribute.as_str(),
        cfg.group_attribute.as_str(),
    ];
    if let Some(template) = &cfg.user_dn_template {
        let dn = template.replace("{username}", &escape_dn_value(username));
        let mut conn = connect(cfg).await?;
        conn.bind(&dn, password).await?;
        let entries = conn.search(&dn, 0, "(objectClass=*)", &attrs).await?;
        let (entry_dn, entry_attrs) = entries
            .into_iter()
            .next()
            .unwrap_or((dn.clone(), BTreeMap::new()));
        return identity_from_entry(cfg, username, &entry_dn, &entry_attrs);
    }

    // Service search, then user bind on a fresh connection.
    let mut conn = connect(cfg).await?;
    if !cfg.bind_dn.trim().is_empty() {
        conn.bind(
            cfg.bind_dn.trim(),
            cfg.bind_password.as_deref().unwrap_or(""),
        )
        .await
        .map_err(|e| match e {
            MailoxError::Unauthorized(msg) => {
                MailoxError::Internal(format!("LDAP service bind failed: {msg}"))
            }
            other => other,
        })?;
    }
    let filter = cfg
        .user_filter
        .replace("{username}", &escape_filter_value(username));
    let entries = conn.search(&cfg.base_dn, 2, &filter, &attrs).await?;
    if entries.len() != 1 {
        return Err(MailoxError::Unauthorized(
            "invalid username or password".into(),
        ));
    }
    let (dn, entry_attrs) = &entries[0];
    let mut user_conn = connect(cfg).await?;
    user_conn.bind(dn, password).await?;
    identity_from_entry(cfg, username, dn, entry_attrs)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[test]
    fn filter_encoding_and_escaping() {
        assert_eq!(escape_filter_value("a*b(c)\\d"), "a\\2ab\\28c\\29\\5cd");
        assert_eq!(escape_dn_value("a,b=c"), "a\\,b\\=c");
        let enc = encode_filter("(|(mail=a@b.c)(uid=a))").expect("filter");
        let (elem, _) = decode_one(&enc).expect("decode");
        assert_eq!(elem.tag, 0xa1);
        assert_eq!(elem.children().expect("children").len(), 2);
        let enc = encode_filter("(!(cn=*))").expect("not");
        let (elem, _) = decode_one(&enc).expect("decode");
        assert_eq!(elem.tag, 0xa2);
        assert!(encode_filter("(mail").is_err());
        assert!(encode_filter("mail=a").is_err());
    }

    /// Mock LDAP server: service bind ok, search returns one entry,
    /// user bind ok only for password "s3cret".
    async fn mock_ldap(listener: TcpListener) {
        loop {
            let Ok((mut sock, _)) = listener.accept().await else {
                return;
            };
            tokio::spawn(async move {
                let mut buf: Vec<u8> = Vec::new();
                loop {
                    let mut chunk = [0u8; 4096];
                    let Ok(n) = sock.read(&mut chunk).await else {
                        return;
                    };
                    if n == 0 {
                        return;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    while let Ok((elem, consumed)) = decode_one(&buf) {
                        buf.drain(..consumed);
                        let children = elem.children().expect("msg");
                        let id = children[0].as_int();
                        let op = &children[1];
                        let respond = |sock_op: Vec<u8>| {
                            let mut body = integer(id);
                            body.extend(sock_op);
                            tlv(0x30, &body)
                        };
                        match op.tag {
                            0x60 => {
                                // Bind: parse dn + password
                                let parts = op.children().expect("bind");
                                let dn = parts[1].as_str();
                                let pw = parts[2].as_str();
                                let ok = dn.starts_with("cn=service")
                                    || (dn.starts_with("uid=alice") && pw == "s3cret");
                                let mut body = enumerated(if ok { 0 } else { 49 });
                                body.extend(octet_string(""));
                                body.extend(octet_string(""));
                                let _ = sock.write_all(&respond(tlv(0x61, &body))).await;
                            }
                            0x63 => {
                                // Search: one entry + done
                                let mut entry =
                                    octet_string("uid=alice,ou=people,dc=example,dc=com");
                                let mut attr_seq = Vec::new();
                                for (name, value) in [
                                    ("mail", "alice@example.com"),
                                    ("displayName", "Alice Example"),
                                    ("memberOf", "cn=mail-admins,dc=example,dc=com"),
                                ] {
                                    let mut attr = octet_string(name);
                                    attr.extend(tlv(0x31, &octet_string(value)));
                                    attr_seq.extend(tlv(0x30, &attr));
                                }
                                entry.extend(tlv(0x30, &attr_seq));
                                let _ = sock.write_all(&respond(tlv(0x64, &entry))).await;
                                let mut done = enumerated(0);
                                done.extend(octet_string(""));
                                done.extend(octet_string(""));
                                let _ = sock.write_all(&respond(tlv(0x65, &done))).await;
                            }
                            _ => return,
                        }
                    }
                }
            });
        }
    }

    #[tokio::test]
    async fn ldap_service_search_then_user_bind() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(mock_ldap(listener));
        let cfg = LdapConfig {
            enabled: true,
            url: format!("ldap://{addr}"),
            bind_dn: "cn=service,dc=example,dc=com".into(),
            bind_password: Some("svc".into()),
            base_dn: "ou=people,dc=example,dc=com".into(),
            ..LdapConfig::default()
        };
        let identity = authenticate(&cfg, "alice", "s3cret").await.expect("auth");
        assert_eq!(identity.email, "alice@example.com");
        assert_eq!(identity.display_name, "Alice Example");
        assert_eq!(identity.groups, vec!["cn=mail-admins,dc=example,dc=com"]);
        // Wrong password and empty password both fail.
        assert!(authenticate(&cfg, "alice", "wrong").await.is_err());
        assert!(authenticate(&cfg, "alice", "").await.is_err());
    }
}
