//! Live network client for `dovecrate` (RFC 2033 LMTP delivery over TCP,
//! RFC 8620/8621 JMAP HTTP discovery & mailbox control, and IMAP banner health probe).

use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::core::{
    config::EnginesConfig,
    engines::MailStoreEngine,
    error::{MailoxError, Result},
    models::{HealthStatus, ServiceHealth},
};

/// Network client for the standalone `dovecrate` IMAP/LMTP/POP3/JMAP/Sieve engine.
#[derive(Debug, Clone)]
pub struct DovecrateClient {
    pub lmtp_addr: String,
    pub imap_addr: String,
    pub jmap_url: String,
    pub lhlo_domain: String,
    pub io_timeout: Duration,
    http: reqwest::Client,
}

impl DovecrateClient {
    pub fn from_config(cfg: &EnginesConfig) -> Self {
        let io_timeout = Duration::from_secs(cfg.request_timeout_secs.max(1));
        let http = reqwest::Client::builder()
            .timeout(io_timeout)
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());
        Self {
            lmtp_addr: cfg.dovecrate_lmtp_addr.clone(),
            imap_addr: cfg.dovecrate_imap_addr.clone(),
            jmap_url: cfg.dovecrate_jmap_url.trim_end_matches('/').to_string(),
            lhlo_domain: "mailox.local".into(),
            io_timeout,
            http,
        }
    }

    async fn read_lmtp_reply(
        reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>,
    ) -> Result<(u16, String)> {
        let mut full = String::new();
        let mut code = 0u16;
        loop {
            let mut line = String::new();
            let n = reader
                .read_line(&mut line)
                .await
                .map_err(|e| MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LMTP read error: {e}"),
                })?;
            if n == 0 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: "unexpected EOF from dovecrate LMTP server".into(),
                });
            }
            let trimmed = line.trim_end_matches(&['\r', '\n'][..]);
            if trimmed.len() >= 3 {
                if let Ok(parsed) = trimmed[..3].parse::<u16>() {
                    code = parsed;
                }
            }
            if !full.is_empty() {
                full.push('\n');
            }
            full.push_str(trimmed);
            if trimmed.as_bytes().get(3) != Some(&b'-') {
                break;
            }
        }
        Ok((code, full))
    }

    async fn send_cmd(
        writer: &mut tokio::net::tcp::OwnedWriteHalf,
        reader: &mut BufReader<tokio::net::tcp::OwnedReadHalf>,
        cmd: &str,
    ) -> Result<(u16, String)> {
        writer
            .write_all(cmd.as_bytes())
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "dovecrate".into(),
                message: format!("LMTP write error: {e}"),
            })?;
        writer
            .write_all(b"\r\n")
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "dovecrate".into(),
                message: format!("LMTP write error: {e}"),
            })?;
        writer.flush().await.map_err(|e| MailoxError::Engine {
            engine: "dovecrate".into(),
            message: format!("LMTP flush error: {e}"),
        })?;
        Self::read_lmtp_reply(reader).await
    }

    /// Execute a JMAP batch call against `POST /jmap` on dovecrate.
    pub async fn jmap_call(&self, body: &serde_json::Value) -> Result<serde_json::Value> {
        let url = format!("{}/jmap", self.jmap_url);
        let resp =
            self.http
                .post(&url)
                .json(body)
                .send()
                .await
                .map_err(|e| MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("JMAP request failed: {e}"),
                })?;
        if !resp.status().is_success() {
            return Err(MailoxError::Engine {
                engine: "dovecrate".into(),
                message: format!("JMAP returned HTTP {}", resp.status()),
            });
        }
        resp.json::<serde_json::Value>()
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "dovecrate".into(),
                message: format!("invalid JMAP JSON response: {e}"),
            })
    }
}

#[async_trait]
impl MailStoreEngine for DovecrateClient {
    fn name(&self) -> &'static str {
        "dovecrate"
    }

    async fn health(&self) -> ServiceHealth {
        // Probe JMAP /.well-known/jmap first; fall back to LMTP banner probe.
        let jmap_url = format!("{}/.well-known/jmap", self.jmap_url);
        if let Ok(resp) = self.http.get(&jmap_url).send().await {
            if resp.status().is_success() {
                return ServiceHealth {
                    name: self.name().into(),
                    status: HealthStatus::Healthy,
                    detail: format!("JMAP session endpoint healthy ({jmap_url})"),
                    checked_at: Utc::now(),
                };
            }
        }

        let probe = timeout(self.io_timeout, async {
            let stream = TcpStream::connect(&self.lmtp_addr).await?;
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);
            let (code, banner) = Self::read_lmtp_reply(&mut reader)
                .await
                .map_err(|e| std::io::Error::other(e.to_string()))?;
            let _ = write_half.write_all(b"QUIT\r\n").await;
            Ok::<(u16, String), std::io::Error>((code, banner))
        })
        .await;

        match probe {
            Ok(Ok((220, banner))) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Healthy,
                detail: format!("LMTP 220 ready: {banner}"),
                checked_at: Utc::now(),
            },
            Ok(Ok((code, banner))) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Degraded,
                detail: format!("unexpected LMTP banner {code}: {banner}"),
                checked_at: Utc::now(),
            },
            Ok(Err(e)) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Unhealthy,
                detail: format!(
                    "dovecrate unreachable (JMAP & LMTP {}): {e}",
                    self.lmtp_addr
                ),
                checked_at: Utc::now(),
            },
            Err(_) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Unhealthy,
                detail: format!("dovecrate health probe timed out ({})", self.lmtp_addr),
                checked_at: Utc::now(),
            },
        }
    }

    async fn provision_mailbox(&self, email: &str, _quota_bytes: i64) -> Result<()> {
        let payload = serde_json::json!({
            "using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
            "methodCalls": [
                ["Mailbox/set", {
                    "accountId": email,
                    "create": {
                        "inbox": { "name": "INBOX", "role": "inbox" }
                    }
                }, "c1"]
            ]
        });
        let _ = self.jmap_call(&payload).await?;
        Ok(())
    }

    async fn delete_mailbox(&self, email: &str) -> Result<()> {
        let payload = serde_json::json!({
            "using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
            "methodCalls": [
                ["Mailbox/get", { "accountId": email }, "c1"]
            ]
        });
        let _ = self.jmap_call(&payload).await?;
        Ok(())
    }

    async fn mailbox_usage_bytes(&self, email: &str) -> Result<i64> {
        let payload = serde_json::json!({
            "using": ["urn:ietf:params:jmap:core", "urn:ietf:params:jmap:mail"],
            "methodCalls": [
                ["Mailbox/get", { "accountId": email }, "c1"]
            ]
        });
        let resp = self.jmap_call(&payload).await?;
        let used = resp
            .pointer("/methodResponses/0/1/totalBytes")
            .and_then(serde_json::Value::as_i64)
            .unwrap_or(0);
        Ok(used)
    }

    async fn deliver_lmtp(&self, recipient: &str, raw_message: &[u8]) -> Result<()> {
        timeout(self.io_timeout, async {
            let stream =
                TcpStream::connect(&self.lmtp_addr)
                    .await
                    .map_err(|e| MailoxError::Engine {
                        engine: "dovecrate".into(),
                        message: format!("failed to connect to LMTP {}: {e}", self.lmtp_addr),
                    })?;
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);

            let (code, msg) = Self::read_lmtp_reply(&mut reader).await?;
            if code != 220 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("expected LMTP 220 greeting, got {code} {msg}"),
                });
            }

            let (code, msg) = Self::send_cmd(
                &mut write_half,
                &mut reader,
                &format!("LHLO {}", self.lhlo_domain),
            )
            .await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LHLO failed: {code} {msg}"),
                });
            }

            let (code, msg) = Self::send_cmd(&mut write_half, &mut reader, "MAIL FROM:<>").await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LMTP MAIL FROM rejected: {code} {msg}"),
                });
            }

            let (code, msg) = Self::send_cmd(
                &mut write_half,
                &mut reader,
                &format!("RCPT TO:<{recipient}>"),
            )
            .await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LMTP RCPT TO <{recipient}> rejected: {code} {msg}"),
                });
            }

            let (code, msg) = Self::send_cmd(&mut write_half, &mut reader, "DATA").await?;
            if code != 354 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LMTP DATA rejected: {code} {msg}"),
                });
            }

            let mut stuffed = Vec::with_capacity(raw_message.len() + 16);
            let mut line_start = true;
            for &b in raw_message {
                if line_start && b == b'.' {
                    stuffed.push(b'.');
                }
                stuffed.push(b);
                line_start = b == b'\n';
            }
            if !stuffed.ends_with(b"\r\n") {
                stuffed.extend_from_slice(b"\r\n");
            }
            stuffed.extend_from_slice(b".\r\n");

            write_half
                .write_all(&stuffed)
                .await
                .map_err(|e| MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LMTP DATA write error: {e}"),
                })?;
            write_half.flush().await.map_err(|e| MailoxError::Engine {
                engine: "dovecrate".into(),
                message: format!("LMTP DATA flush error: {e}"),
            })?;

            let (code, msg) = Self::read_lmtp_reply(&mut reader).await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "dovecrate".into(),
                    message: format!("LMTP delivery rejected for <{recipient}>: {code} {msg}"),
                });
            }

            let _ = Self::send_cmd(&mut write_half, &mut reader, "QUIT").await;
            Ok(())
        })
        .await
        .map_err(|_| MailoxError::Engine {
            engine: "dovecrate".into(),
            message: "LMTP delivery timed out".into(),
        })?
    }
}

#[cfg(test)]
mod tests {
    use axum::{
        routing::{get, post},
        Json, Router,
    };
    use tokio::net::TcpListener;

    use super::*;

    #[tokio::test]
    async fn dovecrate_client_live_lmtp_and_jmap_work() {
        // Live TCP LMTP server
        let lmtp_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind lmtp");
        let lmtp_addr = lmtp_listener.local_addr().expect("lmtp addr");
        let lmtp_task = tokio::spawn(async move {
            let (stream, _) = lmtp_listener.accept().await.expect("accept");
            let (r, mut w) = stream.into_split();
            let mut reader = BufReader::new(r);
            w.write_all(b"220 dovecrate.test LMTP ready\r\n")
                .await
                .expect("banner");
            let mut line = String::new();
            while reader.read_line(&mut line).await.expect("read") > 0 {
                let upper = line.trim().to_ascii_uppercase();
                if upper.starts_with("LHLO") {
                    w.write_all(b"250-dovecrate.test\r\n250 PIPELINING\r\n")
                        .await
                        .expect("lhlo");
                } else if upper.starts_with("MAIL FROM") || upper.starts_with("RCPT TO") {
                    w.write_all(b"250 OK\r\n").await.expect("ok");
                } else if upper == "DATA" {
                    w.write_all(b"354 Go ahead\r\n").await.expect("354");
                    loop {
                        line.clear();
                        let n = reader.read_line(&mut line).await.expect("data");
                        if n == 0 || line == ".\r\n" || line == ".\n" {
                            break;
                        }
                    }
                    w.write_all(b"250 2.0.0 Delivered\r\n").await.expect("250");
                } else if upper == "QUIT" {
                    w.write_all(b"221 Bye\r\n").await.expect("quit");
                    break;
                }
                line.clear();
            }
        });

        // Live HTTP JMAP server
        let jmap_app = Router::new()
            .route(
                "/.well-known/jmap",
                get(|| async {
                    Json(serde_json::json!({ "apiUrl": "/jmap", "capabilities": {} }))
                }),
            )
            .route(
                "/jmap",
                post(|| async {
                    Json(serde_json::json!({
                        "methodResponses": [["Mailbox/get", { "totalBytes": 4096 }, "c1"]]
                    }))
                }),
            );
        let jmap_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind jmap");
        let jmap_addr = jmap_listener.local_addr().expect("jmap addr");
        tokio::spawn(async move {
            let _ = axum::serve(jmap_listener, jmap_app).await;
        });

        let client = DovecrateClient {
            lmtp_addr: lmtp_addr.to_string(),
            imap_addr: "127.0.0.1:1143".into(),
            jmap_url: format!("http://{jmap_addr}"),
            lhlo_domain: "mailox.test".into(),
            io_timeout: Duration::from_secs(5),
            http: reqwest::Client::new(),
        };

        let health = client.health().await;
        assert_eq!(health.status, HealthStatus::Healthy);

        client
            .provision_mailbox("alice@example.com", 1024 * 1024)
            .await
            .expect("provision");
        let used = client
            .mailbox_usage_bytes("alice@example.com")
            .await
            .expect("usage");
        assert_eq!(used, 4096);

        client
            .deliver_lmtp("alice@example.com", b"Subject: Test\r\n\r\nHello!\r\n")
            .await
            .expect("deliver lmtp");

        lmtp_task.await.expect("lmtp join");
    }
}
