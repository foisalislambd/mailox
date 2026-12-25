//! Live network client for `mxwire` (RFC 5321 SMTP/ESMTP submission, banner health probe,
//! persistent filesystem queue inspection/flush/delete, and domain table reload).

use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use async_trait::async_trait;
use chrono::Utc;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::TcpStream;
use tokio::time::timeout;

use crate::core::{
    config::EnginesConfig,
    engines::{MailEnvelope, SmtpEngine},
    error::{MailoxError, Result},
    models::{HealthStatus, QueuedMessage, ServiceHealth},
};

const MAX_RESPONSE_LINE: usize = 8192;

/// Network and queue-directory client for the standalone `mxwire` MTA engine.
#[derive(Debug, Clone)]
pub struct MxWireClient {
    pub smtp_addr: String,
    pub queue_dir: PathBuf,
    pub config_dir: PathBuf,
    pub helo_domain: String,
    pub io_timeout: Duration,
}

impl MxWireClient {
    pub fn from_config(cfg: &EnginesConfig) -> Self {
        Self {
            smtp_addr: cfg.mxwire_smtp_addr.clone(),
            queue_dir: cfg.mxwire_queue_dir.clone(),
            config_dir: cfg.mxwire_config_dir.clone(),
            helo_domain: "mailox.local".into(),
            io_timeout: Duration::from_secs(cfg.request_timeout_secs.max(1)),
        }
    }

    async fn read_smtp_reply(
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
                    engine: "mxwire".into(),
                    message: format!("SMTP read error: {e}"),
                })?;
            if n == 0 {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: "unexpected EOF from mxwire SMTP server".into(),
                });
            }
            if line.len() > MAX_RESPONSE_LINE {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: "SMTP response line exceeded bound".into(),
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
                engine: "mxwire".into(),
                message: format!("SMTP write error: {e}"),
            })?;
        writer
            .write_all(b"\r\n")
            .await
            .map_err(|e| MailoxError::Engine {
                engine: "mxwire".into(),
                message: format!("SMTP write error: {e}"),
            })?;
        writer.flush().await.map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("SMTP flush error: {e}"),
        })?;
        Self::read_smtp_reply(reader).await
    }

    fn dot_stuff(raw: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(raw.len() + 16);
        let mut at_line_start = true;
        for &b in raw {
            if at_line_start && b == b'.' {
                out.push(b'.');
            }
            out.push(b);
            at_line_start = b == b'\n';
        }
        if !out.ends_with(b"\r\n") {
            out.extend_from_slice(b"\r\n");
        }
        out.extend_from_slice(b".\r\n");
        out
    }
}

impl MxWireClient {
    /// mxwire's on-disk queue layout is `queue/meta/{id}.json` +
    /// `queue/body/{id}.eml`; older flat `queue/{id}.json` is still read.
    fn meta_dir(&self) -> PathBuf {
        let d = self.queue_dir.join("meta");
        if d.is_dir() {
            d
        } else {
            self.queue_dir.clone()
        }
    }

    fn body_dir(&self) -> PathBuf {
        let d = self.queue_dir.join("body");
        if d.is_dir() {
            d
        } else {
            self.queue_dir.clone()
        }
    }

    /// Parse one mxwire meta file. `held` is derived from mxwire's
    /// `status == "held"` (its scheduler only delivers active/deferred).
    fn parse_queue_meta(raw: &str) -> Option<QueuedMessage> {
        let mut msg: QueuedMessage = serde_json::from_str(raw).ok()?;
        if let Ok(v) = serde_json::from_str::<serde_json::Value>(raw) {
            match v.get("status").and_then(|x| x.as_str()) {
                Some("held") => msg.held = true,
                // Terminal states are history, not queue: delivered/bounced
                // mail must not keep the queue view growing forever (legacy
                // mxwire versions left these files behind).
                Some("delivered" | "bounced") => return None,
                _ => {}
            }
        }
        Some(msg)
    }

    /// Read-modify-write one queue metadata file, preserving every mxwire
    /// field mailox does not model (status/client_ip/auth_user/dsn/...).
    /// Writing back only the mailox view would corrupt the meta for
    /// mxwire's scheduler, which requires `status`/`updated_at`.
    fn update_queue_item<F: FnOnce(&mut serde_json::Value)>(&self, id: &str, f: F) -> Result<bool> {
        if id.contains('/') || id.contains("..") {
            return Err(MailoxError::Validation("invalid queue item id".into()));
        }
        let dir = self.meta_dir();
        let path = dir.join(format!("{id}.json"));
        if !path.is_file() {
            return Ok(false);
        }
        let raw = fs::read_to_string(&path).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to read queue metadata: {e}"),
        })?;
        let mut value: serde_json::Value =
            serde_json::from_str(&raw).map_err(|e| MailoxError::Engine {
                engine: "mxwire".into(),
                message: format!("queue metadata for '{id}' is not valid JSON: {e}"),
            })?;
        f(&mut value);
        if let Some(obj) = value.as_object_mut() {
            obj.insert(
                "updated_at".into(),
                serde_json::Value::String(Utc::now().to_rfc3339()),
            );
        }
        let updated = serde_json::to_string_pretty(&value).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to encode queue metadata: {e}"),
        })?;
        let tmp = dir.join(format!(".{id}.json.tmp"));
        fs::write(&tmp, updated).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to write queue metadata: {e}"),
        })?;
        fs::rename(&tmp, &path).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to replace queue metadata: {e}"),
        })?;
        Ok(true)
    }

    fn set_held(value: &mut serde_json::Value, held: bool, next: chrono::DateTime<Utc>) {
        if let Some(obj) = value.as_object_mut() {
            obj.insert("held".into(), serde_json::Value::Bool(held));
            obj.insert(
                "status".into(),
                serde_json::Value::String(if held { "held" } else { "active" }.into()),
            );
            obj.insert(
                "next_attempt_at".into(),
                serde_json::Value::String(next.to_rfc3339()),
            );
        }
    }
}

#[async_trait]
impl SmtpEngine for MxWireClient {
    fn name(&self) -> &'static str {
        "mxwire"
    }

    async fn health(&self) -> ServiceHealth {
        let probe = timeout(self.io_timeout, async {
            let stream = TcpStream::connect(&self.smtp_addr).await?;
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);
            let (code, banner) = Self::read_smtp_reply(&mut reader)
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
                detail: format!("SMTP 220 ready: {banner}"),
                checked_at: Utc::now(),
            },
            Ok(Ok((code, banner))) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Degraded,
                detail: format!("unexpected SMTP banner {code}: {banner}"),
                checked_at: Utc::now(),
            },
            Ok(Err(e)) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Unhealthy,
                detail: format!("SMTP connect failed ({}): {e}", self.smtp_addr),
                checked_at: Utc::now(),
            },
            Err(_) => ServiceHealth {
                name: self.name().into(),
                status: HealthStatus::Unhealthy,
                detail: format!("SMTP health probe timed out ({})", self.smtp_addr),
                checked_at: Utc::now(),
            },
        }
    }

    async fn enqueue_message(&self, envelope: MailEnvelope) -> Result<String> {
        if envelope.recipients.is_empty() {
            return Err(MailoxError::Validation(
                "envelope must contain at least one recipient".into(),
            ));
        }

        timeout(self.io_timeout, async {
            let stream =
                TcpStream::connect(&self.smtp_addr)
                    .await
                    .map_err(|e| MailoxError::Engine {
                        engine: "mxwire".into(),
                        message: format!("failed to connect to {}: {e}", self.smtp_addr),
                    })?;
            let (read_half, mut write_half) = stream.into_split();
            let mut reader = BufReader::new(read_half);

            let (code, msg) = Self::read_smtp_reply(&mut reader).await?;
            if code != 220 {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: format!("expected 220 greeting, got {code} {msg}"),
                });
            }

            let (code, msg) = Self::send_cmd(
                &mut write_half,
                &mut reader,
                &format!("EHLO {}", self.helo_domain),
            )
            .await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: format!("EHLO failed: {code} {msg}"),
                });
            }

            let (code, msg) = Self::send_cmd(
                &mut write_half,
                &mut reader,
                &format!("MAIL FROM:<{}>", envelope.sender),
            )
            .await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: format!("MAIL FROM rejected: {code} {msg}"),
                });
            }

            for rcpt in &envelope.recipients {
                let (code, msg) =
                    Self::send_cmd(&mut write_half, &mut reader, &format!("RCPT TO:<{rcpt}>"))
                        .await?;
                if code != 250 && code != 251 {
                    return Err(MailoxError::Engine {
                        engine: "mxwire".into(),
                        message: format!("RCPT TO <{rcpt}> rejected: {code} {msg}"),
                    });
                }
            }

            let (code, msg) = Self::send_cmd(&mut write_half, &mut reader, "DATA").await?;
            if code != 354 {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: format!("DATA rejected: {code} {msg}"),
                });
            }

            let payload = Self::dot_stuff(&envelope.raw_rfc5322);
            write_half
                .write_all(&payload)
                .await
                .map_err(|e| MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: format!("DATA write failed: {e}"),
                })?;
            write_half.flush().await.map_err(|e| MailoxError::Engine {
                engine: "mxwire".into(),
                message: format!("DATA flush failed: {e}"),
            })?;

            let (code, msg) = Self::read_smtp_reply(&mut reader).await?;
            if code != 250 {
                return Err(MailoxError::Engine {
                    engine: "mxwire".into(),
                    message: format!("DATA completion rejected: {code} {msg}"),
                });
            }

            let _ = Self::send_cmd(&mut write_half, &mut reader, "QUIT").await;
            let queue_id = msg
                .split_whitespace()
                .last()
                .unwrap_or("queued")
                .to_string();
            Ok(queue_id)
        })
        .await
        .map_err(|_| MailoxError::Engine {
            engine: "mxwire".into(),
            message: "SMTP submission timed out".into(),
        })?
    }

    async fn queue_depth(&self) -> Result<u64> {
        Ok(self.list_queue().await?.len() as u64)
    }

    async fn list_queue(&self) -> Result<Vec<QueuedMessage>> {
        if !self.queue_dir.is_dir() {
            return Ok(Vec::new());
        }
        let mut items = Vec::new();
        let entries = fs::read_dir(self.meta_dir()).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to read queue dir: {e}"),
        })?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) == Some("json") {
                if let Ok(raw) = fs::read_to_string(&path) {
                    if let Some(msg) = Self::parse_queue_meta(&raw) {
                        items.push(msg);
                    }
                }
            }
        }
        items.sort_by_key(|a| std::cmp::Reverse(a.created_at));
        Ok(items)
    }

    async fn flush_queue(&self) -> Result<u64> {
        if !self.queue_dir.is_dir() {
            return Ok(0);
        }
        let mut flushed = 0u64;
        let now = Utc::now();
        let entries = fs::read_dir(self.meta_dir()).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to read queue dir: {e}"),
        })?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("json") {
                continue;
            }
            let Some(id) = path
                .file_stem()
                .and_then(|x| x.to_str())
                .map(str::to_string)
            else {
                continue;
            };
            let Ok(raw) = fs::read_to_string(&path) else {
                continue;
            };
            let Some(msg) = Self::parse_queue_meta(&raw) else {
                continue;
            };
            if msg.held {
                continue;
            }
            if self
                .update_queue_item(&id, |v| Self::set_held(v, false, now))
                .unwrap_or(false)
            {
                flushed += 1;
            }
        }
        Ok(flushed)
    }

    async fn retry_queue_item(&self, id: &str) -> Result<bool> {
        self.update_queue_item(id, |v| Self::set_held(v, false, Utc::now()))
    }

    async fn hold_queue_item(&self, id: &str) -> Result<bool> {
        self.update_queue_item(id, |v| {
            Self::set_held(v, true, Utc::now() + chrono::Duration::days(3650));
        })
    }

    async fn release_queue_item(&self, id: &str) -> Result<bool> {
        self.retry_queue_item(id).await
    }

    async fn delete_queue_item(&self, id: &str) -> Result<bool> {
        if id.contains('/') || id.contains("..") {
            return Err(MailoxError::Validation("invalid queue item id".into()));
        }
        let meta = self.meta_dir().join(format!("{id}.json"));
        let body = self.body_dir().join(format!("{id}.eml"));
        let mut removed = false;
        if meta.is_file() {
            fs::remove_file(&meta).map_err(|e| MailoxError::Engine {
                engine: "mxwire".into(),
                message: format!("failed to delete queue metadata: {e}"),
            })?;
            removed = true;
        }
        if body.is_file() {
            let _ = fs::remove_file(&body);
        }
        Ok(removed)
    }

    /// Deprecated: mxwire reads routing only from `[routing]` in
    /// `mxwire.toml`; nothing consumes `virtual_domains.txt`. The file is
    /// still written for backward compatibility, but real routing sync is
    /// [`crate::core::provisioning::Provisioner::sync_mxwire`], which
    /// regenerates `mxwire.toml` and requests an engine restart.
    async fn reload_domains(&self, domains: &[String]) -> Result<()> {
        tracing::warn!(
            domains = domains.len(),
            "reload_domains is deprecated and does not affect mxwire routing; \
             use provisioning sync (Provisioner::sync_mxwire) instead"
        );
        fs::create_dir_all(&self.config_dir).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to create mxwire config dir: {e}"),
        })?;
        let path = self.config_dir.join("virtual_domains.txt");
        let body = domains.join("\n");
        fs::write(&path, body).map_err(|e| MailoxError::Engine {
            engine: "mxwire".into(),
            message: format!("failed to write mxwire domains file: {e}"),
        })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use tokio::net::TcpListener;

    use super::*;

    #[tokio::test]
    async fn mxwire_client_live_smtp_health_enqueue_and_queue_control() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let server = tokio::spawn(async move {
            // Accept 2 connections: health probe + enqueue
            for _ in 0..2 {
                let (stream, _) = listener.accept().await.expect("accept");
                let (r, mut w) = stream.into_split();
                let mut reader = BufReader::new(r);
                w.write_all(b"220 mxwire.test ESMTP ready\r\n")
                    .await
                    .expect("banner");
                let mut line = String::new();
                while reader.read_line(&mut line).await.expect("read") > 0 {
                    let upper = line.trim().to_ascii_uppercase();
                    if upper.starts_with("EHLO") {
                        w.write_all(b"250-mxwire.test\r\n250 PIPELINING\r\n")
                            .await
                            .expect("ehlo");
                    } else if upper.starts_with("MAIL FROM") || upper.starts_with("RCPT TO") {
                        w.write_all(b"250 OK\r\n").await.expect("ok");
                    } else if upper == "DATA" {
                        w.write_all(b"354 End data with <CR><LF>.<CR><LF>\r\n")
                            .await
                            .expect("354");
                        loop {
                            line.clear();
                            let n = reader.read_line(&mut line).await.expect("data");
                            if n == 0 || line == ".\r\n" || line == ".\n" {
                                break;
                            }
                        }
                        w.write_all(b"250 2.0.0 Ok: queued as Q-998877\r\n")
                            .await
                            .expect("250");
                    } else if upper == "QUIT" {
                        w.write_all(b"221 Bye\r\n").await.expect("quit");
                        break;
                    }
                    line.clear();
                }
            }
        });

        let tmp = tempfile::tempdir().expect("tempdir");
        let qdir = tmp.path().join("queue");
        fs::create_dir_all(&qdir).expect("mkdir");
        let sample = QueuedMessage {
            id: "msg-001".into(),
            sender: "a@example.com".into(),
            recipients: vec!["b@example.com".into()],
            size_bytes: 512,
            attempts: 1,
            last_error: Some("421 try again".into()),
            next_attempt_at: None,
            held: false,
            created_at: Utc::now(),
        };
        fs::write(
            qdir.join("msg-001.json"),
            serde_json::to_string(&sample).expect("json"),
        )
        .expect("write");
        // Terminal leftovers must not appear in the queue view.
        for (id, status) in [("msg-002", "delivered"), ("msg-003", "bounced")] {
            let mut done = sample.clone();
            done.id = id.into();
            let mut v = serde_json::to_value(&done).expect("value");
            v["status"] = serde_json::Value::String(status.into());
            fs::write(qdir.join(format!("{id}.json")), v.to_string()).expect("write done");
        }

        let client = MxWireClient {
            smtp_addr: addr.to_string(),
            queue_dir: qdir,
            config_dir: tmp.path().join("cfg"),
            helo_domain: "mailox.test".into(),
            io_timeout: Duration::from_secs(5),
        };

        let health = client.health().await;
        assert_eq!(health.status, HealthStatus::Healthy);
        assert!(health.detail.contains("mxwire.test"));

        let qid = client
            .enqueue_message(MailEnvelope {
                sender: "alice@example.com".into(),
                recipients: vec!["bob@example.com".into()],
                raw_rfc5322: b"Subject: Hi\r\n\r\n.dot-stuffed line\r\n".to_vec(),
            })
            .await
            .expect("enqueue");
        assert_eq!(qid, "Q-998877");

        assert_eq!(client.queue_depth().await.expect("depth"), 1);
        assert!(client.hold_queue_item("msg-001").await.expect("hold"));
        assert!(client.list_queue().await.expect("list")[0].held);
        assert_eq!(client.flush_queue().await.expect("flush skips held"), 0);
        assert!(client.release_queue_item("msg-001").await.expect("release"));
        assert!(!client.list_queue().await.expect("list")[0].held);
        assert!(client.retry_queue_item("msg-001").await.expect("retry"));
        assert!(!client.retry_queue_item("nope").await.expect("missing"));
        assert_eq!(client.flush_queue().await.expect("flush"), 1);
        assert!(client.delete_queue_item("msg-001").await.expect("delete"));
        assert_eq!(client.queue_depth().await.expect("depth after"), 0);

        client
            .reload_domains(&["example.com".into()])
            .await
            .expect("reload");
        assert!(tmp.path().join("cfg/virtual_domains.txt").is_file());

        server.await.expect("server join");
    }
}
