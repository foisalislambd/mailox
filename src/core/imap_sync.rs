//! imapsync-style IMAP import: copy folders/messages from a source
//! IMAP account into a local mailbox over IMAP APPEND.
//!
//! Deliberately small, dependency-free IMAP client (LOGIN, LIST,
//! SELECT/CREATE, UID SEARCH, UID FETCH, APPEND) with implicit TLS
//! support. Deduplication is by `Message-ID` within each destination
//! folder, so re-running a job copies only what is missing; messages
//! without a Message-ID are always copied (documented limit). Flags
//! (`\Seen`, `\Answered`, `\Flagged`, `\Draft`, `\Deleted`) and the
//! internal date are preserved.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, BufReader};

use crate::core::error::{MailoxError, Result};

/// Connection parameters for one IMAP endpoint.
#[derive(Debug, Clone)]
pub struct ImapEndpoint {
    pub host: String,
    pub port: u16,
    pub tls: bool,
    pub username: String,
    pub password: String,
}

/// Outcome counters for one sync run.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct SyncOutcome {
    pub folders: u64,
    pub copied: u64,
    pub skipped: u64,
}

trait AsyncStream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> AsyncStream for T {}
type BoxStream = Box<dyn AsyncStream>;

struct ImapClient {
    reader: BufReader<BoxStream>,
    tag: u64,
}

fn quote(value: &str) -> String {
    format!("\"{}\"", value.replace('\\', "\\\\").replace('"', "\\\""))
}

impl ImapClient {
    async fn connect(endpoint: &ImapEndpoint) -> Result<Self> {
        let timeout = Duration::from_secs(30);
        let tcp = tokio::time::timeout(
            timeout,
            tokio::net::TcpStream::connect((endpoint.host.as_str(), endpoint.port)),
        )
        .await
        .map_err(|_| MailoxError::Internal("IMAP connect timed out".into()))?
        .map_err(|e| {
            MailoxError::Internal(format!(
                "IMAP connect to {}:{} failed: {e}",
                endpoint.host, endpoint.port
            ))
        })?;
        let stream: BoxStream = if endpoint.tls {
            let roots =
                rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
            #[allow(deprecated)]
            let provider = Arc::new(rustls::crypto::ring::default_provider());
            let cfg = rustls::ClientConfig::builder_with_provider(provider)
                .with_safe_default_protocol_versions()
                .map_err(|e| MailoxError::Internal(format!("IMAP TLS setup: {e}")))?
                .with_root_certificates(roots)
                .with_no_client_auth();
            let connector = tokio_rustls::TlsConnector::from(Arc::new(cfg));
            let server_name = rustls::pki_types::ServerName::try_from(endpoint.host.clone())
                .map_err(|_| {
                    MailoxError::Validation(format!("invalid IMAP host '{}'", endpoint.host))
                })?;
            let tls = tokio::time::timeout(timeout, connector.connect(server_name, tcp))
                .await
                .map_err(|_| MailoxError::Internal("IMAP TLS handshake timed out".into()))?
                .map_err(|e| MailoxError::Internal(format!("IMAP TLS handshake failed: {e}")))?;
            Box::new(tls)
        } else {
            Box::new(tcp)
        };
        let mut client = Self {
            reader: BufReader::new(stream),
            tag: 0,
        };
        // Server greeting.
        let greeting = client.read_line().await?;
        if !greeting.starts_with("* OK") && !greeting.starts_with("* PREAUTH") {
            return Err(MailoxError::Internal(format!(
                "IMAP server refused connection: {}",
                greeting.trim()
            )));
        }
        if greeting.starts_with("* OK") {
            client
                .command(&format!(
                    "LOGIN {} {}",
                    quote(&endpoint.username),
                    quote(&endpoint.password)
                ))
                .await
                .map_err(|_| {
                    MailoxError::Unauthorized(format!(
                        "IMAP login failed for '{}' at {}:{}",
                        endpoint.username, endpoint.host, endpoint.port
                    ))
                })?;
        }
        Ok(client)
    }

    async fn read_line(&mut self) -> Result<String> {
        let mut line = String::new();
        let n = tokio::time::timeout(Duration::from_secs(120), self.reader.read_line(&mut line))
            .await
            .map_err(|_| MailoxError::Internal("IMAP read timed out".into()))?
            .map_err(|e| MailoxError::Internal(format!("IMAP read failed: {e}")))?;
        if n == 0 {
            return Err(MailoxError::Internal("IMAP connection closed".into()));
        }
        Ok(line)
    }

    async fn read_exact(&mut self, len: usize) -> Result<Vec<u8>> {
        let mut buf = vec![0u8; len];
        tokio::time::timeout(Duration::from_secs(300), self.reader.read_exact(&mut buf))
            .await
            .map_err(|_| MailoxError::Internal("IMAP literal read timed out".into()))?
            .map_err(|e| MailoxError::Internal(format!("IMAP literal read failed: {e}")))?;
        Ok(buf)
    }

    /// Send a command, collecting untagged lines (with literals
    /// inlined as `Vec<u8>` segments appended to `literals`).
    async fn command_collect(&mut self, command: &str) -> Result<(Vec<String>, Vec<Vec<u8>>)> {
        self.tag += 1;
        let tag = format!("m{}", self.tag);
        self.reader
            .get_mut()
            .write_all(format!("{tag} {command}\r\n").as_bytes())
            .await
            .map_err(|e| MailoxError::Internal(format!("IMAP write failed: {e}")))?;
        let mut lines = Vec::new();
        let mut literals = Vec::new();
        loop {
            let line = self.read_line().await?;
            if let Some(rest) = line.strip_prefix(&format!("{tag} ")) {
                if rest.starts_with("OK") {
                    return Ok((lines, literals));
                }
                return Err(MailoxError::Internal(format!(
                    "IMAP command failed: {}",
                    rest.trim()
                )));
            }
            // Literal at end of line: {n}\r\n followed by n bytes.
            if let Some(literal_len) = parse_literal_len(&line) {
                let data = self.read_exact(literal_len).await?;
                literals.push(data);
                // Remainder of the response line follows the literal.
                let tail = self.read_line().await?;
                lines.push(format!("{}{}", line.trim_end(), tail));
            } else {
                lines.push(line);
            }
        }
    }

    async fn command(&mut self, command: &str) -> Result<Vec<String>> {
        Ok(self.command_collect(command).await?.0)
    }

    async fn list_folders(&mut self) -> Result<Vec<(String, String)>> {
        let lines = self.command("LIST \"\" \"*\"").await?;
        let mut folders = Vec::new();
        for line in lines {
            if !line.starts_with("* LIST") {
                continue;
            }
            // * LIST (\HasNoChildren) "/" "INBOX"
            let quoted: Vec<String> = extract_quoted(&line);
            if let Some(name) = quoted.last() {
                let delimiter = quoted
                    .get(quoted.len().saturating_sub(2))
                    .cloned()
                    .unwrap_or_else(|| "/".into());
                folders.push((name.clone(), delimiter));
            }
        }
        Ok(folders)
    }

    async fn select(&mut self, folder: &str) -> Result<()> {
        self.command(&format!("SELECT {}", quote(folder))).await?;
        Ok(())
    }

    async fn ensure_folder(&mut self, folder: &str) -> Result<()> {
        if self.select(folder).await.is_err() {
            // CREATE may fail if it already exists; SELECT decides.
            let _ = self.command(&format!("CREATE {}", quote(folder))).await;
            self.select(folder).await?;
        }
        Ok(())
    }

    async fn uid_search_all(&mut self) -> Result<Vec<u64>> {
        let lines = self.command("UID SEARCH ALL").await?;
        let mut uids = Vec::new();
        for line in lines {
            if let Some(rest) = line.trim().strip_prefix("* SEARCH") {
                for part in rest.split_whitespace() {
                    if let Ok(uid) = part.parse() {
                        uids.push(uid);
                    }
                }
            }
        }
        Ok(uids)
    }

    /// Message-IDs present in the currently selected folder.
    async fn folder_message_ids(&mut self) -> Result<HashSet<String>> {
        let uids = self.uid_search_all().await?;
        let mut ids = HashSet::new();
        for chunk in uids.chunks(200) {
            let set = chunk
                .iter()
                .map(u64::to_string)
                .collect::<Vec<_>>()
                .join(",");
            let (_lines, literals) = self
                .command_collect(&format!(
                    "UID FETCH {set} (BODY.PEEK[HEADER.FIELDS (MESSAGE-ID)])"
                ))
                .await?;
            for literal in literals {
                if let Some(id) = message_id_of(&literal) {
                    ids.insert(id);
                }
            }
        }
        Ok(ids)
    }

    /// Fetch one message: (flags, internal_date, raw).
    async fn fetch_message(&mut self, uid: u64) -> Result<(Vec<String>, Option<String>, Vec<u8>)> {
        let (lines, literals) = self
            .command_collect(&format!("UID FETCH {uid} (FLAGS INTERNALDATE BODY.PEEK[])"))
            .await?;
        let raw = literals
            .into_iter()
            .next()
            .ok_or_else(|| MailoxError::Internal(format!("IMAP FETCH {uid} returned no body")))?;
        let meta = lines.join(" ");
        Ok((parse_flags(&meta), parse_internal_date(&meta), raw))
    }

    async fn append(
        &mut self,
        folder: &str,
        flags: &[String],
        internal_date: Option<&str>,
        raw: &[u8],
    ) -> Result<()> {
        self.tag += 1;
        let tag = format!("m{}", self.tag);
        let flag_list = flags
            .iter()
            .filter(|f| f.as_str() != "\\Recent")
            .cloned()
            .collect::<Vec<_>>()
            .join(" ");
        let date = internal_date
            .map(|d| format!(" \"{d}\""))
            .unwrap_or_default();
        let header = format!(
            "{tag} APPEND {} ({flag_list}){date} {{{}}}\r\n",
            quote(folder),
            raw.len()
        );
        let stream = self.reader.get_mut();
        stream
            .write_all(header.as_bytes())
            .await
            .map_err(|e| MailoxError::Internal(format!("IMAP APPEND write failed: {e}")))?;
        // Wait for continuation (or an immediate tagged error).
        let line = self.read_line().await?;
        if line.starts_with(&format!("{tag} ")) {
            return Err(MailoxError::Internal(format!(
                "IMAP APPEND rejected: {}",
                line.trim()
            )));
        }
        let stream = self.reader.get_mut();
        stream
            .write_all(raw)
            .await
            .map_err(|e| MailoxError::Internal(format!("IMAP APPEND body failed: {e}")))?;
        stream
            .write_all(b"\r\n")
            .await
            .map_err(|e| MailoxError::Internal(format!("IMAP APPEND body failed: {e}")))?;
        loop {
            let line = self.read_line().await?;
            if let Some(rest) = line.strip_prefix(&format!("{tag} ")) {
                if rest.starts_with("OK") {
                    return Ok(());
                }
                return Err(MailoxError::Internal(format!(
                    "IMAP APPEND failed: {}",
                    rest.trim()
                )));
            }
        }
    }

    async fn logout(&mut self) {
        let _ = self.command("LOGOUT").await;
    }
}

fn parse_literal_len(line: &str) -> Option<usize> {
    let trimmed = line.trim_end();
    let open = trimmed.rfind('{')?;
    if !trimmed.ends_with('}') {
        return None;
    }
    trimmed[open + 1..trimmed.len() - 1].parse().ok()
}

fn extract_quoted(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '"' {
            let mut value = String::new();
            while let Some(c) = chars.next() {
                match c {
                    '\\' => {
                        if let Some(escaped) = chars.next() {
                            value.push(escaped);
                        }
                    }
                    '"' => break,
                    _ => value.push(c),
                }
            }
            out.push(value);
        }
    }
    out
}

fn parse_flags(meta: &str) -> Vec<String> {
    let Some(start) = meta.find("FLAGS (") else {
        return Vec::new();
    };
    let rest = &meta[start + 7..];
    let Some(end) = rest.find(')') else {
        return Vec::new();
    };
    rest[..end].split_whitespace().map(str::to_string).collect()
}

fn parse_internal_date(meta: &str) -> Option<String> {
    let start = meta.find("INTERNALDATE \"")? + 14;
    let rest = &meta[start..];
    let end = rest.find('"')?;
    Some(rest[..end].to_string())
}

/// Extract the normalized Message-ID from raw headers, if present.
pub fn message_id_of(raw: &[u8]) -> Option<String> {
    let text = String::from_utf8_lossy(raw);
    let mut current: Option<String> = None;
    for line in text.lines() {
        if line.is_empty() {
            break;
        }
        if line.starts_with([' ', '\t']) {
            if let Some(value) = current.as_mut() {
                value.push(' ');
                value.push_str(line.trim());
            }
            continue;
        }
        if let Some(value) = current.take() {
            return Some(normalize_message_id(&value));
        }
        if line.len() > 11 && line[..11].eq_ignore_ascii_case("message-id:") {
            current = Some(line[11..].trim().to_string());
        }
    }
    current.map(|v| normalize_message_id(&v))
}

fn normalize_message_id(value: &str) -> String {
    value
        .trim()
        .trim_matches(|c| c == '<' || c == '>')
        .trim()
        .to_ascii_lowercase()
}

/// Map a source folder to its destination name.
pub fn dest_folder_name(source: &str, delimiter: &str, prefix: &str) -> String {
    if source.eq_ignore_ascii_case("INBOX") {
        return "INBOX".to_string();
    }
    let converted = if delimiter == "/" || delimiter.is_empty() {
        source.to_string()
    } else {
        source.replace(delimiter, "/")
    };
    if prefix.is_empty() {
        converted
    } else {
        format!("{}/{}", prefix.trim_end_matches('/'), converted)
    }
}

/// Run one sync: copy every non-excluded source folder into the
/// destination, skipping Message-IDs already present there.
/// `cancel` is checked between messages.
pub async fn run_sync(
    source: &ImapEndpoint,
    dest: &ImapEndpoint,
    exclude_folders: &[String],
    dest_prefix: &str,
    max_message_bytes: usize,
    cancel: &AtomicBool,
) -> Result<SyncOutcome> {
    let mut source_client = ImapClient::connect(source).await?;
    let mut dest_client = ImapClient::connect(dest).await?;
    let mut outcome = SyncOutcome::default();
    let folders = source_client.list_folders().await?;
    for (folder, delimiter) in folders {
        if exclude_folders
            .iter()
            .any(|excluded| excluded.eq_ignore_ascii_case(&folder))
        {
            continue;
        }
        if cancel.load(Ordering::Relaxed) {
            source_client.logout().await;
            dest_client.logout().await;
            return Err(MailoxError::Validation("sync job cancelled".into()));
        }
        let dest_folder = dest_folder_name(&folder, &delimiter, dest_prefix);
        if source_client.select(&folder).await.is_err() {
            continue; // e.g. \Noselect containers
        }
        dest_client.ensure_folder(&dest_folder).await?;
        let existing = dest_client.folder_message_ids().await.unwrap_or_default();
        let uids = source_client.uid_search_all().await?;
        outcome.folders += 1;
        for uid in uids {
            if cancel.load(Ordering::Relaxed) {
                source_client.logout().await;
                dest_client.logout().await;
                return Err(MailoxError::Validation("sync job cancelled".into()));
            }
            let (flags, date, raw) = source_client.fetch_message(uid).await?;
            if raw.len() > max_message_bytes {
                outcome.skipped += 1;
                continue;
            }
            if let Some(id) = message_id_of(&raw) {
                if existing.contains(&id) {
                    outcome.skipped += 1;
                    continue;
                }
            }
            dest_client
                .append(&dest_folder, &flags, date.as_deref(), &raw)
                .await?;
            outcome.copied += 1;
        }
    }
    source_client.logout().await;
    dest_client.logout().await;
    Ok(outcome)
}

/// Encrypt a stored sync password with the operator secret
/// (Argon2id-derived key + XChaCha20-Poly1305, same construction as
/// backup encryption). Output is base64 `salt|nonce|ciphertext`.
pub fn encrypt_secret(secret: &str, plaintext: &str) -> Result<String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use chacha20poly1305::{aead::Aead, KeyInit, XChaCha20Poly1305, XNonce};
    use rand::RngCore;
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let key = derive_key(secret, &salt)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let ciphertext = cipher
        .encrypt(XNonce::from_slice(&nonce), plaintext.as_bytes())
        .map_err(|_| MailoxError::Internal("sync password encryption failed".into()))?;
    let mut out = Vec::with_capacity(16 + 24 + ciphertext.len());
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(STANDARD.encode(out))
}

/// Decrypt a password stored by [`encrypt_secret`].
pub fn decrypt_secret(secret: &str, encoded: &str) -> Result<String> {
    use base64::{engine::general_purpose::STANDARD, Engine as _};
    use chacha20poly1305::{aead::Aead, KeyInit, XChaCha20Poly1305, XNonce};
    let data = STANDARD
        .decode(encoded)
        .map_err(|_| MailoxError::Validation("stored sync password is corrupt".into()))?;
    if data.len() < 16 + 24 {
        return Err(MailoxError::Validation(
            "stored sync password is corrupt".into(),
        ));
    }
    let salt: [u8; 16] = data[..16].try_into().expect("16 bytes");
    let key = derive_key(secret, &salt)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let plain = cipher
        .decrypt(XNonce::from_slice(&data[16..40]), &data[40..])
        .map_err(|_| {
            MailoxError::Validation(
                "cannot decrypt stored sync password (wrong MAILOX_SYNC_SECRET?)".into(),
            )
        })?;
    String::from_utf8(plain)
        .map_err(|_| MailoxError::Validation("stored sync password is corrupt".into()))
}

fn derive_key(secret: &str, salt: &[u8; 16]) -> Result<[u8; 32]> {
    let argon2 = argon2::Argon2::new(
        argon2::Algorithm::Argon2id,
        argon2::Version::V0x13,
        argon2::Params::default(),
    );
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(secret.as_bytes(), salt, &mut key)
        .map_err(|e| MailoxError::Internal(format!("sync secret KDF failed: {e}")))?;
    Ok(key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn message_id_and_folder_mapping() {
        let raw = b"From: a@b.c\r\nMessage-ID: <ABC123@Example.COM>\r\nSubject: hi\r\n\r\nbody";
        assert_eq!(message_id_of(raw).as_deref(), Some("abc123@example.com"));
        assert_eq!(
            message_id_of(b"Subject: x\r\n\r\nMessage-ID: <late@x>"),
            None
        );
        assert_eq!(dest_folder_name("INBOX", ".", "Import"), "INBOX");
        assert_eq!(
            dest_folder_name("Archive.2024", ".", "Import"),
            "Import/Archive/2024"
        );
        assert_eq!(dest_folder_name("Sent", "/", ""), "Sent");
    }

    #[test]
    fn secret_encryption_roundtrip() {
        let enc = encrypt_secret("operator-secret", "mailbox-pw").expect("encrypt");
        assert!(!enc.contains("mailbox-pw"));
        assert_eq!(
            decrypt_secret("operator-secret", &enc).expect("decrypt"),
            "mailbox-pw"
        );
        assert!(decrypt_secret("wrong-secret", &enc).is_err());
    }
}
