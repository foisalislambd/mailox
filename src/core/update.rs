//! Update mechanism: current version, release check against a
//! GitHub-releases-shaped endpoint, and semver comparison. The actual
//! upgrade is scripted in `deploy/update.sh` (backup → pull pinned images
//! → compose up → health check → rollback hint), because mailox must not
//! replace itself from inside its own container.

use serde::{Deserialize, Serialize};

use crate::core::error::{MailoxError, Result};

/// Version of this build (Cargo package version).
pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateStatus {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: Option<String>,
    pub checked_at: chrono::DateTime<chrono::Utc>,
}

/// Parse "v1.2.3" / "1.2.3" into comparable (major, minor, patch).
pub fn parse_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = trimmed.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse().ok()?;
    let minor = parts.next().unwrap_or("0").parse().ok()?;
    let patch = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer(latest: &str, current: &str) -> bool {
    match (parse_semver(latest), parse_semver(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

/// Extract (tag, html_url) from a GitHub "latest release" JSON payload.
pub fn parse_release_payload(payload: &serde_json::Value) -> Result<(String, Option<String>)> {
    let tag = payload
        .get("tag_name")
        .and_then(|v| v.as_str())
        .ok_or_else(|| MailoxError::Validation("release payload missing tag_name".into()))?
        .to_string();
    let url = payload
        .get("html_url")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    Ok((tag, url))
}

/// Query the configured release endpoint and compare with this build.
pub async fn check_for_update(check_url: &str) -> Result<UpdateStatus> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .user_agent(format!("mailox/{CURRENT_VERSION}"))
        .build()
        .map_err(|e| MailoxError::Internal(format!("update check client: {e}")))?;
    let response = client
        .get(check_url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .map_err(|e| MailoxError::Internal(format!("update check request failed: {e}")))?;
    if !response.status().is_success() {
        return Err(MailoxError::Internal(format!(
            "update check endpoint returned {}",
            response.status()
        )));
    }
    let payload: serde_json::Value = response
        .json()
        .await
        .map_err(|e| MailoxError::Internal(format!("update check payload: {e}")))?;
    let (tag, url) = parse_release_payload(&payload)?;
    Ok(UpdateStatus {
        current_version: CURRENT_VERSION.to_string(),
        update_available: is_newer(&tag, CURRENT_VERSION),
        latest_version: Some(tag.trim_start_matches('v').to_string()),
        release_url: url,
        checked_at: chrono::Utc::now(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison() {
        assert!(is_newer("v0.2.0", "0.1.0"));
        assert!(is_newer("1.0.0", "0.9.9"));
        assert!(!is_newer("v0.1.0", "0.1.0"));
        assert!(!is_newer("0.0.9", "0.1.0"));
        assert!(!is_newer("not-a-version", "0.1.0"));
        assert_eq!(parse_semver("v1.2"), Some((1, 2, 0)));
    }

    #[test]
    fn release_payload_parsing() {
        let payload = serde_json::json!({
            "tag_name": "v0.3.1",
            "html_url": "https://github.com/foisalislambd/mailox/releases/tag/v0.3.1"
        });
        let (tag, url) = parse_release_payload(&payload).expect("parse");
        assert_eq!(tag, "v0.3.1");
        assert!(url.expect("url").contains("v0.3.1"));
        assert!(parse_release_payload(&serde_json::json!({})).is_err());
    }
}
