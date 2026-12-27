//! Live-tail log viewer support: secret redaction and bounded file
//! tailing for the configured log sources (`logs.sources`).
//!
//! Only files explicitly configured as sources can be read through the
//! API; there is no arbitrary-path access. Every line passes through
//! [`redact_line`] before it leaves the process, so credentials that
//! engines accidentally log (passwords, bearer tokens, API keys,
//! Argon2 hashes, DKIM private keys) are not exposed to the panel.

use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use crate::core::error::{MailoxError, Result};

/// Bounded tail read: at most this many bytes from the file end.
const MAX_TAIL_BYTES: u64 = 4 * 1024 * 1024;

/// Keys whose values are always masked in log lines.
const SECRET_KEYS: &[&str] = &[
    "password",
    "passwd",
    "pwd",
    "secret",
    "token",
    "api_key",
    "apikey",
    "api-key",
    "authorization",
    "cookie",
    "session",
    "private_key",
    "client_secret",
    "bind_password",
    "passphrase",
];

/// Mask secrets in one log line. Handles `key=value`, `key: value`,
/// `"key": "value"`, `Bearer <token>`, Argon2 PHC strings, and PEM
/// private-key blocks. Deliberately over-redacts: a masked harmless
/// value is fine, a leaked credential is not.
pub fn redact_line(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let lower = line.to_ascii_lowercase();

    if lower.contains("begin") && lower.contains("private key") {
        return "[redacted private key]".to_string();
    }

    let bytes = line.as_bytes();
    let mut i = 0usize;
    while i < line.len() {
        // Argon2 PHC hash: $argon2id$v=19$m=...,t=...,p=...$salt$hash
        if lower[i..].starts_with("$argon2") {
            let end = line[i..]
                .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
                .map_or(line.len(), |off| i + off);
            out.push_str("$argon2[redacted]");
            i = end;
            continue;
        }
        // Bearer token
        if lower[i..].starts_with("bearer ") {
            out.push_str(&line[i..i + 7]);
            let start = i + 7;
            let end = line[start..]
                .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
                .map_or(line.len(), |off| start + off);
            out.push_str("[redacted]");
            i = end;
            continue;
        }
        // key=value / key: value / "key": "value"
        let mut matched = false;
        for key in SECRET_KEYS {
            if lower[i..].starts_with(key) {
                let after = i + key.len();
                // Word boundary before the key.
                let boundary_before =
                    i == 0 || !bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'_';
                if !boundary_before {
                    continue;
                }
                let mut j = after;
                // Optional closing quote, then separator.
                if j < line.len() && (bytes[j] == b'"' || bytes[j] == b'\'') {
                    j += 1;
                }
                while j < line.len() && bytes[j] == b' ' {
                    j += 1;
                }
                if j < line.len() && (bytes[j] == b'=' || bytes[j] == b':') {
                    j += 1;
                    while j < line.len() && bytes[j] == b' ' {
                        j += 1;
                    }
                    let quoted = j < line.len() && (bytes[j] == b'"' || bytes[j] == b'\'');
                    let quote = if quoted { bytes[j] } else { 0 };
                    if quoted {
                        j += 1;
                    }
                    let value_start = j;
                    let value_end = if quoted {
                        line[j..]
                            .find(quote as char)
                            .map_or(line.len(), |off| j + off)
                    } else {
                        line[j..]
                            .find(|c: char| c.is_whitespace() || c == ',' || c == ';' || c == '&')
                            .map_or(line.len(), |off| j + off)
                    };
                    if value_end > value_start {
                        // `Authorization: Bearer <token>` — the scheme
                        // word is not the secret; mask through the
                        // credential that follows it.
                        let mut end = value_end;
                        let value = &line[value_start..value_end];
                        if value.eq_ignore_ascii_case("bearer")
                            || value.eq_ignore_ascii_case("basic")
                        {
                            let rest = &line[end..];
                            let skipped = rest.len() - rest.trim_start().len();
                            let tok_start = end + skipped;
                            end = line[tok_start..]
                                .find(|c: char| c.is_whitespace() || c == '"' || c == '\'')
                                .map_or(line.len(), |off| tok_start + off);
                        }
                        out.push_str(&line[i..value_start]);
                        out.push_str("[redacted]");
                        i = end;
                        matched = true;
                        break;
                    }
                }
            }
        }
        if matched {
            continue;
        }
        // Copy one char (UTF-8 safe).
        let ch_len = line[i..].chars().next().map_or(1, char::len_utf8);
        out.push_str(&line[i..i + ch_len]);
        i += ch_len;
    }
    out
}

/// Read the last `max_lines` lines of `path` (bounded read from the
/// end of the file), each redacted. Returns `(lines, file_size)`.
pub fn tail_lines(path: &Path, max_lines: usize) -> Result<(Vec<String>, u64)> {
    let mut file = File::open(path).map_err(|e| {
        MailoxError::NotFound(format!("log file '{}' unavailable: {e}", path.display()))
    })?;
    let size = file
        .metadata()
        .map_err(|e| MailoxError::Internal(format!("log stat failed: {e}")))?
        .len();
    // Read at most ~4 MiB from the tail; enough for max_lines of
    // ordinary log lines without loading a huge file.
    let start = size.saturating_sub(MAX_TAIL_BYTES);
    file.seek(SeekFrom::Start(start))
        .map_err(|e| MailoxError::Internal(format!("log seek failed: {e}")))?;
    let mut buf = Vec::with_capacity((size - start) as usize);
    file.read_to_end(&mut buf)
        .map_err(|e| MailoxError::Internal(format!("log read failed: {e}")))?;
    let text = String::from_utf8_lossy(&buf);
    let mut lines: Vec<&str> = text.lines().collect();
    if start > 0 && !lines.is_empty() {
        lines.remove(0); // partial first line
    }
    let skip = lines.len().saturating_sub(max_lines);
    Ok((lines[skip..].iter().map(|l| redact_line(l)).collect(), size))
}

/// Read complete new lines appended since byte `offset`. Handles
/// truncation/rotation (file shrank) by restarting from the beginning.
/// Returns `(lines, new_offset)`; a trailing partial line is held back
/// until its newline arrives.
pub fn read_appended(path: &Path, offset: u64) -> Result<(Vec<String>, u64)> {
    let mut file = File::open(path).map_err(|e| {
        MailoxError::NotFound(format!("log file '{}' unavailable: {e}", path.display()))
    })?;
    let size = file
        .metadata()
        .map_err(|e| MailoxError::Internal(format!("log stat failed: {e}")))?
        .len();
    let start = if offset > size { 0 } else { offset };
    if size == start {
        return Ok((Vec::new(), size));
    }
    file.seek(SeekFrom::Start(start))
        .map_err(|e| MailoxError::Internal(format!("log seek failed: {e}")))?;
    let mut buf = Vec::with_capacity((size - start) as usize);
    file.read_to_end(&mut buf)
        .map_err(|e| MailoxError::Internal(format!("log read failed: {e}")))?;
    let text = String::from_utf8_lossy(&buf);
    match text.rfind('\n') {
        Some(last_nl) => {
            let complete = &text[..last_nl];
            let lines = complete.lines().map(redact_line).collect();
            Ok((lines, start + (last_nl as u64) + 1))
        }
        None => Ok((Vec::new(), start)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn redacts_secrets_in_common_shapes() {
        assert_eq!(
            redact_line("login user=alice password=hunter2 ok"),
            "login user=alice password=[redacted] ok"
        );
        assert_eq!(
            redact_line(r#"{"username":"a@b.c","client_secret": "s3cr3t"}"#),
            r#"{"username":"a@b.c","client_secret": "[redacted]"}"#
        );
        assert_eq!(
            redact_line("Authorization: Bearer abc.def.ghi"),
            "Authorization: [redacted]"
        );
        assert_eq!(
            redact_line("hash $argon2id$v=19$m=19456,t=2,p=1$c2FsdA$aGFzaA stored"),
            "hash $argon2[redacted] stored"
        );
        assert_eq!(
            redact_line("-----BEGIN PRIVATE KEY-----"),
            "[redacted private key]"
        );
        // Harmless lines pass through untouched.
        assert_eq!(
            redact_line("smtp accepted from 203.0.113.7 queue=abc123"),
            "smtp accepted from 203.0.113.7 queue=abc123"
        );
        // "tokenizer" is not the "token" key.
        assert_eq!(redact_line("tokenizer=fast"), "tokenizer=fast");
    }

    #[test]
    fn tail_and_appended_follow_rotation() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let path = tmp.path().join("mailox.log");
        {
            let mut f = File::create(&path).expect("create");
            for i in 0..10 {
                writeln!(f, "line {i} password=x{i}").expect("write");
            }
        }
        let (lines, size) = tail_lines(&path, 3).expect("tail");
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[2], "line 9 password=[redacted]");

        // Append a complete + a partial line: partial is held back.
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&path)
                .expect("open");
            writeln!(f, "line 10").expect("write");
            write!(f, "partial").expect("write");
        }
        let (new, offset) = read_appended(&path, size).expect("appended");
        assert_eq!(new, vec!["line 10".to_string()]);
        {
            let mut f = std::fs::OpenOptions::new()
                .append(true)
                .open(&path)
                .expect("open");
            writeln!(f, " done").expect("write");
        }
        let (new, _) = read_appended(&path, offset).expect("appended2");
        assert_eq!(new, vec!["partial done".to_string()]);

        // Truncation (rotation): offset beyond size restarts.
        std::fs::write(&path, "fresh\n").expect("truncate");
        let (new, _) = read_appended(&path, offset + 10_000).expect("rotated");
        assert_eq!(new, vec!["fresh".to_string()]);
    }
}
