use std::collections::{HashMap, VecDeque};
use std::net::IpAddr;
use std::sync::RwLock;

use crate::core::{models::BanEntry, MailoxError, Result};
use async_trait::async_trait;
use chrono::{DateTime, Duration, Utc};
use redis::{aio::ConnectionManager, AsyncCommands};

/// Backend storage for `BruteForceGuard`, implemented by Valkey/Redis and an in-memory store.
#[async_trait]
pub trait GuardStore: Send + Sync {
    async fn ping(&self) -> Result<()>;
    async fn get_ban(&self, ip: IpAddr) -> Result<Option<BanEntry>>;
    async fn set_ban(&self, entry: BanEntry) -> Result<()>;
    async fn remove_ban(&self, ip: IpAddr) -> Result<bool>;
    async fn list_bans(&self) -> Result<Vec<BanEntry>>;

    /// Record a hit in a sliding window and return the count of hits within `window_secs`.
    async fn record_window_hit(&self, key: &str, window_secs: u64) -> Result<u64>;
    async fn clear_window(&self, key: &str) -> Result<()>;
}

/// In-memory store for tests and standalone local runs without Valkey/Redis.
#[derive(Default)]
pub struct InMemoryGuardStore {
    bans: RwLock<HashMap<IpAddr, BanEntry>>,
    windows: RwLock<HashMap<String, VecDeque<DateTime<Utc>>>>,
}

impl InMemoryGuardStore {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait]
impl GuardStore for InMemoryGuardStore {
    async fn ping(&self) -> Result<()> {
        Ok(())
    }

    async fn get_ban(&self, ip: IpAddr) -> Result<Option<BanEntry>> {
        let now = Utc::now();
        let mut guard = self
            .bans
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        if let Some(entry) = guard.get(&ip) {
            if entry.expires_at > now {
                return Ok(Some(entry.clone()));
            }
            guard.remove(&ip);
        }
        Ok(None)
    }

    async fn set_ban(&self, entry: BanEntry) -> Result<()> {
        let mut guard = self
            .bans
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.insert(entry.ip, entry);
        Ok(())
    }

    async fn remove_ban(&self, ip: IpAddr) -> Result<bool> {
        let mut guard = self
            .bans
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        Ok(guard.remove(&ip).is_some())
    }

    async fn list_bans(&self) -> Result<Vec<BanEntry>> {
        let now = Utc::now();
        let mut guard = self
            .bans
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.retain(|_, b| b.expires_at > now);
        let mut list: Vec<BanEntry> = guard.values().cloned().collect();
        list.sort_by_key(|a| std::cmp::Reverse(a.banned_at));
        Ok(list)
    }

    async fn record_window_hit(&self, key: &str, window_secs: u64) -> Result<u64> {
        let now = Utc::now();
        let cutoff = now - Duration::seconds(window_secs as i64);
        let mut guard = self
            .windows
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        let deque = guard.entry(key.to_string()).or_default();
        while let Some(&front) = deque.front() {
            if front < cutoff {
                deque.pop_front();
            } else {
                break;
            }
        }
        deque.push_back(now);
        Ok(deque.len() as u64)
    }

    async fn clear_window(&self, key: &str) -> Result<()> {
        let mut guard = self
            .windows
            .write()
            .map_err(|_| MailoxError::Internal("lock poisoned".into()))?;
        guard.remove(key);
        Ok(())
    }
}

/// Valkey / Redis-backed guard store using sorted sets for sliding-window tracking.
#[derive(Clone)]
pub struct RedisGuardStore {
    conn: ConnectionManager,
    prefix: String,
}

impl RedisGuardStore {
    pub async fn connect(url: &str, prefix: impl Into<String>) -> Result<Self> {
        let client = redis::Client::open(url)
            .map_err(|e| MailoxError::Cache(format!("invalid Redis/Valkey URL: {e}")))?;
        let conn = ConnectionManager::new(client)
            .await
            .map_err(|e| MailoxError::Cache(format!("failed to connect to Valkey/Redis: {e}")))?;
        Ok(Self {
            conn,
            prefix: prefix.into(),
        })
    }

    fn ban_key(&self, ip: IpAddr) -> String {
        format!("{}:ban:{ip}", self.prefix)
    }

    fn ban_index_key(&self) -> String {
        format!("{}:bans:index", self.prefix)
    }

    fn window_key(&self, key: &str) -> String {
        format!("{}:win:{key}", self.prefix)
    }
}

#[async_trait]
impl GuardStore for RedisGuardStore {
    async fn ping(&self) -> Result<()> {
        let mut conn = self.conn.clone();
        let _: String = redis::cmd("PING")
            .query_async(&mut conn)
            .await
            .map_err(|e| MailoxError::Cache(format!("Valkey/Redis ping failed: {e}")))?;
        Ok(())
    }

    async fn get_ban(&self, ip: IpAddr) -> Result<Option<BanEntry>> {
        let mut conn = self.conn.clone();
        let raw: Option<String> = conn
            .get(self.ban_key(ip))
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        match raw {
            Some(json) => {
                let entry: BanEntry = serde_json::from_str(&json)
                    .map_err(|e| MailoxError::Cache(format!("corrupt ban JSON: {e}")))?;
                Ok(Some(entry))
            }
            None => Ok(None),
        }
    }

    async fn set_ban(&self, entry: BanEntry) -> Result<()> {
        let mut conn = self.conn.clone();
        let ttl = (entry.expires_at - Utc::now()).num_seconds().max(1) as u64;
        let json = serde_json::to_string(&entry).map_err(|e| MailoxError::Cache(e.to_string()))?;
        let _: () = conn
            .set_ex(self.ban_key(entry.ip), json, ttl)
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        let _: () = conn
            .sadd(self.ban_index_key(), entry.ip.to_string())
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        Ok(())
    }

    async fn remove_ban(&self, ip: IpAddr) -> Result<bool> {
        let mut conn = self.conn.clone();
        let deleted: u64 = conn
            .del(self.ban_key(ip))
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        let _: () = conn
            .srem(self.ban_index_key(), ip.to_string())
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        Ok(deleted > 0)
    }

    async fn list_bans(&self) -> Result<Vec<BanEntry>> {
        let mut conn = self.conn.clone();
        let members: Vec<String> = conn
            .smembers(self.ban_index_key())
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        let mut active = Vec::new();
        for m in members {
            if let Ok(ip) = m.parse::<IpAddr>() {
                if let Some(entry) = self.get_ban(ip).await? {
                    active.push(entry);
                } else {
                    let _: () = conn
                        .srem(self.ban_index_key(), &m)
                        .await
                        .unwrap_or_default();
                }
            }
        }
        active.sort_by_key(|a| std::cmp::Reverse(a.banned_at));
        Ok(active)
    }

    async fn record_window_hit(&self, key: &str, window_secs: u64) -> Result<u64> {
        let mut conn = self.conn.clone();
        let redis_key = self.window_key(key);
        let now_ms = Utc::now().timestamp_millis();
        let cutoff_ms = now_ms - (window_secs as i64 * 1000);
        let member = format!("{now_ms}:{}", rand_suffix());

        let _: () = conn
            .zrembyscore(&redis_key, i64::MIN, cutoff_ms)
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        let _: () = conn
            .zadd(&redis_key, member, now_ms)
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        let _: () = conn
            .expire(&redis_key, window_secs as i64)
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        let count: u64 = conn
            .zcard(&redis_key)
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        Ok(count)
    }

    async fn clear_window(&self, key: &str) -> Result<()> {
        let mut conn = self.conn.clone();
        let _: () = conn
            .del(self.window_key(key))
            .await
            .map_err(|e| MailoxError::Cache(e.to_string()))?;
        Ok(())
    }
}

fn rand_suffix() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static SEQ: AtomicU64 = AtomicU64::new(1);
    SEQ.fetch_add(1, Ordering::Relaxed)
}
