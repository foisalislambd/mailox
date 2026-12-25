//! ManageSieve (RFC 5804) client used to push each mailbox's combined
//! Sieve script (filters + vacation) into dovecrate, which binds
//! `[managesieve] 0.0.0.0:4190` (see `deploy/dovecrate.example.toml`).
//!
//! Authentication is SASL PLAIN with the mailbox address and its password
//! (read back from dovecrate's `accounts` table via the provisioner —
//! dovecrate currently compares that column as plaintext, see
//! `core::provisioning` module docs). Whether dovecrate's ManageSieve
//! accepts PLAIN over the plaintext internal link is **unverified against
//! the live engine**; failures surface as loud API errors, never as fake
//! success, and the script stays stored in the mailox DB for retry.

use std::time::Duration;

use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::core::error::{MailoxError, Result};

/// Script name mailox owns in every mailbox.
pub const SCRIPT_NAME: &str = "mailox";

const MAX_LINE: usize = 8192;

fn engine_err(message: String) -> MailoxError {
    MailoxError::Engine {
        engine: "dovecrate-managesieve".into(),
        message,
    }
}

async fn read_line(reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>) -> Result<String> {
    let mut line = String::new();
    let n = reader
        .read_line(&mut line)
        .await
        .map_err(|e| engine_err(format!("read failed: {e}")))?;
    if n == 0 {
        return Err(engine_err("unexpected EOF from ManageSieve server".into()));
    }
    if line.len() > MAX_LINE {
        return Err(engine_err(
            "ManageSieve response line exceeded bound".into(),
        ));
    }
    Ok(line.trim_end_matches(['\r', '\n']).to_string())
}

/// Read a full response: capability/string lines until OK/NO/BYE.
async fn read_response(
    reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>,
) -> Result<Vec<String>> {
    let mut lines = Vec::new();
    loop {
        let line = read_line(reader).await?;
        let done = line == "OK"
            || line.starts_with("OK ")
            || line == "NO"
            || line.starts_with("NO ")
            || line == "BYE"
            || line.starts_with("BYE ");
        lines.push(line);
        if done {
            return Ok(lines);
        }
        if lines.len() > 64 {
            return Err(engine_err("ManageSieve response too long".into()));
        }
    }
}

fn expect_ok(lines: &[String], step: &str) -> Result<()> {
    match lines.last() {
        Some(last) if last == "OK" || last.starts_with("OK ") => Ok(()),
        Some(last) => Err(engine_err(format!("{step} rejected: {last}"))),
        None => Err(engine_err(format!("{step}: empty response"))),
    }
}

async fn send(writer: &mut tokio::net::tcp::OwnedWriteHalf, bytes: &[u8]) -> Result<()> {
    writer
        .write_all(bytes)
        .await
        .map_err(|e| engine_err(format!("write failed: {e}")))?;
    writer
        .flush()
        .await
        .map_err(|e| engine_err(format!("flush failed: {e}")))
}

/// Upload `script` as the mailbox's active `mailox` script.
/// `addr` is `host:port` of dovecrate's ManageSieve listener.
pub async fn put_active_script(
    addr: &str,
    mailbox: &str,
    password: &str,
    script: &str,
    io_timeout: Duration,
) -> Result<()> {
    timeout(io_timeout, async {
        let stream = TcpStream::connect(addr)
            .await
            .map_err(|e| engine_err(format!("connect to {addr} failed: {e}")))?;
        let (read_half, mut writer) = stream.into_split();
        let mut reader = BufReader::new(read_half);

        // Greeting: capability lines terminated by OK.
        let greeting = read_response(&mut reader).await?;
        expect_ok(&greeting, "greeting")?;

        // AUTHENTICATE "PLAIN" {len+} \0user\0pass  (literal-plus, RFC 5804 §1.8)
        let mut plain = Vec::with_capacity(mailbox.len() + password.len() + 2);
        plain.push(0u8);
        plain.extend_from_slice(mailbox.as_bytes());
        plain.push(0u8);
        plain.extend_from_slice(password.as_bytes());
        let encoded = B64.encode(&plain);
        send(
            &mut writer,
            format!(
                "AUTHENTICATE \"PLAIN\" {{{}+}}\r\n{encoded}\r\n",
                encoded.len()
            )
            .as_bytes(),
        )
        .await?;
        // Some servers answer with a continuation challenge first.
        let mut resp = read_response(&mut reader).await?;
        if resp.last().is_some_and(std::string::String::is_empty) {
            send(&mut writer, b"\r\n").await?;
            resp = read_response(&mut reader).await?;
        }
        expect_ok(&resp, "AUTHENTICATE")?;

        // PUTSCRIPT "mailox" {len+} <script>
        send(
            &mut writer,
            format!("PUTSCRIPT \"{SCRIPT_NAME}\" {{{}+}}\r\n", script.len()).as_bytes(),
        )
        .await?;
        send(&mut writer, script.as_bytes()).await?;
        if !script.ends_with('\n') {
            send(&mut writer, b"\r\n").await?;
        }
        let resp = read_response(&mut reader).await?;
        expect_ok(&resp, "PUTSCRIPT")?;

        send(
            &mut writer,
            format!("SETACTIVE \"{SCRIPT_NAME}\"\r\n").as_bytes(),
        )
        .await?;
        let resp = read_response(&mut reader).await?;
        expect_ok(&resp, "SETACTIVE")?;

        let _ = send(&mut writer, b"LOGOUT\r\n").await;
        Ok(())
    })
    .await
    .map_err(|_| engine_err(format!("ManageSieve push to {addr} timed out")))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn put_active_script_speaks_managesieve() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr").to_string();
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.expect("accept");
            let (r, mut w) = stream.into_split();
            let mut reader = BufReader::new(r);
            w.write_all(b"\"IMPLEMENTATION\" \"dovecrate\"\r\n\"SASL\" \"PLAIN\"\r\nOK\r\n")
                .await
                .expect("greeting");
            let mut seen = Vec::new();
            // AUTHENTICATE line + literal, PUTSCRIPT line + script, SETACTIVE, LOGOUT
            for _ in 0..6 {
                let mut line = String::new();
                let n = reader.read_line(&mut line).await.expect("read");
                if n == 0 {
                    break;
                }
                let trimmed = line.trim_end().to_string();
                seen.push(trimmed.clone());
                if trimmed.starts_with("AUTHENTICATE") || trimmed.starts_with("PUTSCRIPT") {
                    continue; // literal follows on the next line
                }
                if trimmed.starts_with("SETACTIVE") || trimmed == "keep;" {
                    w.write_all(b"OK\r\n").await.expect("ok");
                } else if trimmed == "LOGOUT" {
                    w.write_all(b"OK\r\n").await.expect("ok");
                    break;
                } else {
                    // base64 PLAIN literal
                    w.write_all(b"OK\r\n").await.expect("ok");
                }
            }
            seen
        });

        put_active_script(
            &addr,
            "a@example.com",
            "secret",
            "keep;\n",
            Duration::from_secs(5),
        )
        .await
        .expect("push");

        let seen = server.await.expect("join");
        assert!(seen[0].starts_with("AUTHENTICATE \"PLAIN\""));
        assert!(seen.iter().any(|l| l.starts_with("PUTSCRIPT \"mailox\"")));
        assert!(seen.iter().any(|l| l == "SETACTIVE \"mailox\""));
    }
}
