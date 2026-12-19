//! Versioned, SHA-256-verified tar.gz backup and restore for Mailox state,
//! DKIM keys, and TLS certificates.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};

use chrono::{DateTime, Utc};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::core::{
    error::{MailoxError, Result},
    models::{
        Alias, DkimKey, Domain, ForwardingHost, Mailbox, MtaStsPolicy, RateLimitRule, RelayHost,
        SpamPolicy, TlsPolicy, TransportMap,
    },
};

/// Full logical state snapshot serialized inside `state.json` in a backup archive.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BackupStateSnapshot {
    pub version: u32,
    pub created_at: DateTime<Utc>,
    pub hostname: String,
    pub domains: Vec<Domain>,
    pub mailboxes: Vec<Mailbox>,
    pub aliases: Vec<Alias>,
    pub dkim_keys: Vec<DkimKey>,
    #[serde(default)]
    pub transports: Vec<TransportMap>,
    #[serde(default)]
    pub relayhosts: Vec<RelayHost>,
    #[serde(default)]
    pub fwdhosts: Vec<ForwardingHost>,
    #[serde(default)]
    pub tls_policies: Vec<TlsPolicy>,
    #[serde(default)]
    pub spam_policies: Vec<SpamPolicy>,
    #[serde(default)]
    pub ratelimits: Vec<RateLimitRule>,
    #[serde(default)]
    pub mta_sts_policies: Vec<MtaStsPolicy>,
    #[serde(default)]
    pub mailbox_password_hashes: BTreeMap<String, String>,
    #[serde(default)]
    pub dkim_private_keys: BTreeMap<uuid::Uuid, String>,
}

/// Checksum manifest stored at `manifest.json` inside the archive.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub format_version: u32,
    pub created_at: DateTime<Utc>,
    pub hostname: String,
    pub files_sha256: BTreeMap<String, String>,
}

/// Summary returned after creating a backup archive.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupReport {
    pub archive_path: PathBuf,
    pub file_count: usize,
    pub total_bytes: u64,
    pub manifest: BackupManifest,
}

/// Create a compressed `.tar.gz` backup archive containing `state.json`,
/// any files under `cert_dir` (if present), and a SHA-256 `manifest.json`.
pub fn create_backup_archive(
    archive_path: &Path,
    snapshot: &BackupStateSnapshot,
    cert_dir: Option<&Path>,
) -> Result<BackupReport> {
    if let Some(parent) = archive_path.parent() {
        fs::create_dir_all(parent).map_err(|e| {
            MailoxError::Internal(format!("failed to create backup directory: {e}"))
        })?;
    }

    let state_bytes = serde_json::to_vec_pretty(snapshot)
        .map_err(|e| MailoxError::Internal(format!("failed to serialize backup state: {e}")))?;

    let mut entries: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    entries.insert("state.json".into(), state_bytes);

    if let Some(dir) = cert_dir {
        if dir.is_dir() {
            collect_dir_files(dir, dir, "certs", &mut entries)?;
        }
    }

    let mut files_sha256 = BTreeMap::new();
    for (rel_path, bytes) in &entries {
        files_sha256.insert(rel_path.clone(), hex::encode(Sha256::digest(bytes)));
    }

    let manifest = BackupManifest {
        format_version: 1,
        created_at: Utc::now(),
        hostname: snapshot.hostname.clone(),
        files_sha256,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| MailoxError::Internal(format!("failed to serialize manifest: {e}")))?;

    let file = File::create(archive_path)
        .map_err(|e| MailoxError::Internal(format!("failed to create archive: {e}")))?;
    let gz = GzEncoder::new(file, Compression::default());
    let mut tar = tar::Builder::new(gz);

    append_tar_bytes(&mut tar, "manifest.json", &manifest_bytes)?;
    for (rel_path, bytes) in &entries {
        append_tar_bytes(&mut tar, rel_path, bytes)?;
    }

    let gz = tar
        .into_inner()
        .map_err(|e| MailoxError::Internal(format!("failed to finalize tar: {e}")))?;
    gz.finish()
        .map_err(|e| MailoxError::Internal(format!("failed to finalize gzip: {e}")))?;

    let total_bytes = fs::metadata(archive_path).map_or(0, |m| m.len());

    Ok(BackupReport {
        archive_path: archive_path.to_path_buf(),
        file_count: entries.len() + 1,
        total_bytes,
        manifest,
    })
}

/// Verify SHA-256 checksums, extract `BackupStateSnapshot`, and optionally restore
/// TLS certificates into `cert_restore_dir`.
pub fn restore_backup_archive(
    archive_path: &Path,
    cert_restore_dir: Option<&Path>,
) -> Result<(BackupStateSnapshot, usize)> {
    let file = File::open(archive_path)
        .map_err(|e| MailoxError::NotFound(format!("cannot open backup archive: {e}")))?;
    let gz = GzDecoder::new(file);
    let mut archive = tar::Archive::new(gz);

    let mut extracted: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for entry_res in archive
        .entries()
        .map_err(|e| MailoxError::Internal(format!("failed to read tar entries: {e}")))?
    {
        let mut entry =
            entry_res.map_err(|e| MailoxError::Internal(format!("corrupt tar entry: {e}")))?;
        let path_str = entry
            .path()
            .map_err(|e| MailoxError::Internal(format!("invalid tar entry path: {e}")))?
            .to_string_lossy()
            .to_string();
        if path_str.contains("..") || path_str.starts_with('/') {
            return Err(MailoxError::Validation(format!(
                "unsafe path in backup archive: '{path_str}'"
            )));
        }
        let mut buf = Vec::new();
        entry
            .read_to_end(&mut buf)
            .map_err(|e| MailoxError::Internal(format!("failed to read '{path_str}': {e}")))?;
        extracted.insert(path_str, buf);
    }

    let manifest_raw = extracted
        .get("manifest.json")
        .ok_or_else(|| MailoxError::Validation("backup archive missing manifest.json".into()))?;
    let manifest: BackupManifest = serde_json::from_slice(manifest_raw)
        .map_err(|e| MailoxError::Validation(format!("invalid manifest.json: {e}")))?;

    for (rel_path, expected_sha) in &manifest.files_sha256 {
        let actual_bytes = extracted.get(rel_path).ok_or_else(|| {
            MailoxError::Validation(format!(
                "backup missing file listed in manifest: '{rel_path}'"
            ))
        })?;
        let actual_sha = hex::encode(Sha256::digest(actual_bytes));
        if &actual_sha != expected_sha {
            return Err(MailoxError::Validation(format!(
                "checksum mismatch for '{rel_path}'"
            )));
        }
    }

    let state_raw = extracted
        .get("state.json")
        .ok_or_else(|| MailoxError::Validation("backup archive missing state.json".into()))?;
    let snapshot: BackupStateSnapshot = serde_json::from_slice(state_raw)
        .map_err(|e| MailoxError::Validation(format!("invalid state.json: {e}")))?;

    let mut restored_certs = 0usize;
    if let Some(target_dir) = cert_restore_dir {
        for (rel_path, bytes) in &extracted {
            if let Some(cert_rel) = rel_path.strip_prefix("certs/") {
                let dest = target_dir.join(cert_rel);
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent).map_err(|e| {
                        MailoxError::Internal(format!("failed to create cert dir: {e}"))
                    })?;
                }
                fs::write(&dest, bytes).map_err(|e| {
                    MailoxError::Internal(format!("failed to restore cert file: {e}"))
                })?;
                restored_certs += 1;
            }
        }
    }

    Ok((snapshot, restored_certs))
}

fn append_tar_bytes<W: std::io::Write>(
    tar: &mut tar::Builder<W>,
    rel_path: &str,
    bytes: &[u8],
) -> Result<()> {
    let mut header = tar::Header::new_gnu();
    header.set_size(bytes.len() as u64);
    header.set_mode(0o600);
    header.set_cksum();
    tar.append_data(&mut header, rel_path, bytes)
        .map_err(|e| MailoxError::Internal(format!("tar append '{rel_path}' failed: {e}")))
}

fn collect_dir_files(
    root: &Path,
    dir: &Path,
    prefix: &str,
    out: &mut BTreeMap<String, Vec<u8>>,
) -> Result<()> {
    let read_dir = fs::read_dir(dir)
        .map_err(|e| MailoxError::Internal(format!("failed to read '{}': {e}", dir.display())))?;
    for entry_res in read_dir {
        let entry =
            entry_res.map_err(|e| MailoxError::Internal(format!("failed to iterate dir: {e}")))?;
        let path = entry.path();
        if path.is_dir() {
            collect_dir_files(root, &path, prefix, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| MailoxError::Internal(format!("strip_prefix failed: {e}")))?;
            let key = format!("{prefix}/{}", rel.to_string_lossy());
            let bytes = fs::read(&path)
                .map_err(|e| MailoxError::Internal(format!("failed to read file: {e}")))?;
            out.insert(key, bytes);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_and_restore_roundtrip_verifies_checksums() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let cert_src = tmp.path().join("certs_src/example.com");
        fs::create_dir_all(&cert_src).expect("mkdir");
        fs::write(cert_src.join("fullchain.pem"), b"CERT-DATA").expect("write cert");

        let archive = tmp.path().join("mailox-backup.tar.gz");
        let snapshot = BackupStateSnapshot {
            version: 1,
            created_at: Utc::now(),
            hostname: "mail.example.com".into(),
            ..Default::default()
        };

        let report =
            create_backup_archive(&archive, &snapshot, Some(&tmp.path().join("certs_src")))
                .expect("backup");
        assert!(report.total_bytes > 0);
        assert_eq!(report.manifest.files_sha256.len(), 2);

        let cert_dst = tmp.path().join("certs_restored");
        let (restored, count) = restore_backup_archive(&archive, Some(&cert_dst)).expect("restore");
        assert_eq!(restored.hostname, "mail.example.com");
        assert_eq!(count, 1);
        assert_eq!(
            fs::read(cert_dst.join("example.com/fullchain.pem")).expect("read restored"),
            b"CERT-DATA"
        );
    }
}
