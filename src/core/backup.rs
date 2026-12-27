//! Versioned, SHA-256-verified tar.gz backup and restore for Mailox state,
//! DKIM keys, TLS certificates, mail data, DAV data, and config directories.
//!
//! Format v2: `manifest.json` (SHA-256 per file) + `state.json` (full
//! logical snapshot incl. password/secret hashes) + `certs/…`, `mail/…`,
//! `dav/…`, `config/…` file trees. Archives may optionally be encrypted
//! with a passphrase (Argon2id KDF + XChaCha20-Poly1305 AEAD); encrypted
//! archives start with the `MLXBKP1` magic and restore requires the same
//! passphrase. Plain v1 archives still restore.
//!
//! Note: entries are collected in memory before archiving (same as v1);
//! very large maildirs need RAM proportional to the uncompressed size.
//! Streaming archiving is a documented follow-up, not silently assumed.

use std::collections::BTreeMap;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    XChaCha20Poly1305, XNonce,
};
use chrono::{DateTime, Utc};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::core::{
    error::{MailoxError, Result},
    models::{
        AdminUser, Alias, ApiKey, AppPassword, BccMap, DkimKey, Domain, ForwardingHost, Mailbox,
        MailboxTemplate, MtaStsPolicy, OAuth2Client, RateLimitRule, RecipientMap, RelayHost,
        SpamPolicy, SpamSettings, SyncJob, TlsPolicy, TransportMap,
    },
};

const ENCRYPTED_MAGIC: &[u8; 8] = b"MLXBKP1\0";

/// Full logical state snapshot serialized inside `state.json` in a backup archive.
/// Secret fields that models skip during serialization (password hashes,
/// DKIM private keys, relay passwords, …) are carried in the side maps so a
/// restore is actually complete; that is why archives must be protected
/// (0600 file mode, optional passphrase encryption).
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
    // --- v2 completeness ---
    #[serde(default)]
    pub admins: Vec<AdminUser>,
    #[serde(default)]
    pub admin_password_hashes: BTreeMap<String, String>,
    #[serde(default)]
    pub app_passwords: Vec<AppPassword>,
    #[serde(default)]
    pub app_password_hashes: BTreeMap<uuid::Uuid, String>,
    #[serde(default)]
    pub oauth2_clients: Vec<OAuth2Client>,
    #[serde(default)]
    pub oauth2_client_secret_hashes: BTreeMap<String, String>,
    #[serde(default)]
    pub api_keys: Vec<ApiKey>,
    #[serde(default)]
    pub api_key_hashes: BTreeMap<uuid::Uuid, String>,
    #[serde(default)]
    pub bcc_maps: Vec<BccMap>,
    #[serde(default)]
    pub recipient_maps: Vec<RecipientMap>,
    #[serde(default)]
    pub relayhost_passwords: BTreeMap<uuid::Uuid, String>,
    #[serde(default)]
    pub transport_passwords: BTreeMap<uuid::Uuid, String>,
    #[serde(default)]
    pub settings: BTreeMap<String, String>,
    #[serde(default)]
    pub spam_settings: Vec<SpamSettings>,
    #[serde(default)]
    pub mailbox_templates: Vec<MailboxTemplate>,
    #[serde(default)]
    pub sync_jobs: Vec<SyncJob>,
    /// Encrypted sync-job source passwords (side map, like other secrets).
    #[serde(default)]
    pub sync_job_passwords: BTreeMap<uuid::Uuid, String>,
    #[serde(default)]
    pub sync_job_dest_passwords: BTreeMap<uuid::Uuid, String>,
}

/// Checksum manifest stored at `manifest.json` inside the archive.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupManifest {
    pub format_version: u32,
    pub created_at: DateTime<Utc>,
    pub hostname: String,
    pub files_sha256: BTreeMap<String, String>,
    /// Prefixes of file trees included (certs, mail, dav, config).
    #[serde(default)]
    pub included_trees: Vec<String>,
}

/// Summary returned after creating a backup archive.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackupReport {
    pub archive_path: PathBuf,
    pub file_count: usize,
    pub total_bytes: u64,
    pub encrypted: bool,
    pub manifest: BackupManifest,
}

/// Options for [`create_backup_archive_with_options`].
#[derive(Debug, Default, Clone)]
pub struct BackupOptions {
    /// Extra directory trees as (archive prefix, source dir), e.g.
    /// ("mail", maildir), ("dav", davbay data), ("config", /opt/mailox/config).
    pub extra_dirs: Vec<(String, PathBuf)>,
    /// When set, the whole archive is passphrase-encrypted.
    pub passphrase: Option<String>,
}

/// Targets for restoring file trees out of an archive.
#[derive(Debug, Default, Clone)]
pub struct RestoreTargets {
    pub cert_dir: Option<PathBuf>,
    pub mail_dir: Option<PathBuf>,
    pub dav_dir: Option<PathBuf>,
    pub config_dir: Option<PathBuf>,
    pub passphrase: Option<String>,
}

/// What a restore extracted, per tree.
#[derive(Debug, Default, Clone, Serialize, Deserialize)]
pub struct RestoreFileReport {
    pub certs: usize,
    pub mail_files: usize,
    pub dav_files: usize,
    pub config_files: usize,
}

fn derive_key(passphrase: &str, salt: &[u8; 16]) -> Result<[u8; 32]> {
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::default());
    let mut key = [0u8; 32];
    argon2
        .hash_password_into(passphrase.as_bytes(), salt, &mut key)
        .map_err(|e| MailoxError::Internal(format!("backup KDF failed: {e}")))?;
    Ok(key)
}

fn encrypt_archive(plain: &[u8], passphrase: &str) -> Result<Vec<u8>> {
    let mut salt = [0u8; 16];
    let mut nonce = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let key = derive_key(passphrase, &salt)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    let ciphertext = cipher
        .encrypt(XNonce::from_slice(&nonce), plain)
        .map_err(|_| MailoxError::Internal("backup encryption failed".into()))?;
    let mut out = Vec::with_capacity(8 + 16 + 24 + ciphertext.len());
    out.extend_from_slice(ENCRYPTED_MAGIC);
    out.extend_from_slice(&salt);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

fn decrypt_archive(data: &[u8], passphrase: Option<&str>) -> Result<Vec<u8>> {
    if !data.starts_with(ENCRYPTED_MAGIC) {
        return Ok(data.to_vec());
    }
    let passphrase = passphrase.ok_or_else(|| {
        MailoxError::Validation(
            "backup archive is encrypted; a passphrase is required to restore".into(),
        )
    })?;
    if data.len() < 8 + 16 + 24 {
        return Err(MailoxError::Validation(
            "encrypted backup is truncated".into(),
        ));
    }
    let salt: [u8; 16] = data[8..24].try_into().expect("16 bytes");
    let nonce = &data[24..48];
    let key = derive_key(passphrase, &salt)?;
    let cipher = XChaCha20Poly1305::new((&key).into());
    cipher
        .decrypt(XNonce::from_slice(nonce), &data[48..])
        .map_err(|_| {
            MailoxError::Validation(
                "backup decryption failed (wrong passphrase or corrupt archive)".into(),
            )
        })
}

/// Create a backup archive (v1-compatible entry point: state + certs only).
pub fn create_backup_archive(
    archive_path: &Path,
    snapshot: &BackupStateSnapshot,
    cert_dir: Option<&Path>,
) -> Result<BackupReport> {
    let mut options = BackupOptions::default();
    if let Some(dir) = cert_dir {
        options.extra_dirs.push(("certs".into(), dir.to_path_buf()));
    }
    create_backup_archive_with_options(archive_path, snapshot, &options)
}

/// Create a compressed `.tar.gz` backup containing `state.json`, every
/// configured file tree, and a SHA-256 `manifest.json`; optionally
/// passphrase-encrypted. The archive file is created mode 0600 on Unix.
pub fn create_backup_archive_with_options(
    archive_path: &Path,
    snapshot: &BackupStateSnapshot,
    options: &BackupOptions,
) -> Result<BackupReport> {
    if let Some(parent) = archive_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| {
                MailoxError::Internal(format!("failed to create backup directory: {e}"))
            })?;
        }
    }

    let state_bytes = serde_json::to_vec_pretty(snapshot)
        .map_err(|e| MailoxError::Internal(format!("failed to serialize backup state: {e}")))?;

    let mut entries: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    entries.insert("state.json".into(), state_bytes);

    let mut included_trees = Vec::new();
    for (prefix, dir) in &options.extra_dirs {
        if dir.is_dir() {
            collect_dir_files(dir, dir, prefix, &mut entries)?;
            included_trees.push(prefix.clone());
        }
    }

    let mut files_sha256 = BTreeMap::new();
    for (rel_path, bytes) in &entries {
        files_sha256.insert(rel_path.clone(), hex::encode(Sha256::digest(bytes)));
    }

    let manifest = BackupManifest {
        format_version: 2,
        created_at: Utc::now(),
        hostname: snapshot.hostname.clone(),
        files_sha256,
        included_trees,
    };
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)
        .map_err(|e| MailoxError::Internal(format!("failed to serialize manifest: {e}")))?;

    let mut tar_bytes: Vec<u8> = Vec::new();
    {
        let gz = GzEncoder::new(&mut tar_bytes, Compression::default());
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
    }

    let encrypted = options.passphrase.is_some();
    let final_bytes = match &options.passphrase {
        Some(pass) => encrypt_archive(&tar_bytes, pass)?,
        None => tar_bytes,
    };
    write_private_file(archive_path, &final_bytes)?;

    Ok(BackupReport {
        archive_path: archive_path.to_path_buf(),
        file_count: entries.len() + 1,
        total_bytes: final_bytes.len() as u64,
        encrypted,
        manifest,
    })
}

fn write_private_file(path: &Path, bytes: &[u8]) -> Result<()> {
    fs::write(path, bytes)
        .map_err(|e| MailoxError::Internal(format!("failed to write archive: {e}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Verify checksums and extract the snapshot, restoring certs into
/// `cert_restore_dir` (v1-compatible entry point).
pub fn restore_backup_archive(
    archive_path: &Path,
    cert_restore_dir: Option<&Path>,
) -> Result<(BackupStateSnapshot, usize)> {
    let targets = RestoreTargets {
        cert_dir: cert_restore_dir.map(Path::to_path_buf),
        ..Default::default()
    };
    let (snapshot, report) = restore_backup_archive_with_targets(archive_path, &targets)?;
    Ok((snapshot, report.certs))
}

/// Full restore: verify every manifest checksum first, then write each
/// file tree to its target dir. Nothing is written if verification fails.
pub fn restore_backup_archive_with_targets(
    archive_path: &Path,
    targets: &RestoreTargets,
) -> Result<(BackupStateSnapshot, RestoreFileReport)> {
    let raw = fs::read(archive_path)
        .map_err(|e| MailoxError::NotFound(format!("cannot open backup archive: {e}")))?;
    let plain = decrypt_archive(&raw, targets.passphrase.as_deref())?;

    let gz = GzDecoder::new(&plain[..]);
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
        if path_str.contains("..") || path_str.starts_with('/') || path_str.contains('\\') {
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

    let mut report = RestoreFileReport::default();
    for (prefix, target, counter) in [
        ("certs/", &targets.cert_dir, &mut report.certs),
        ("mail/", &targets.mail_dir, &mut report.mail_files),
        ("dav/", &targets.dav_dir, &mut report.dav_files),
        ("config/", &targets.config_dir, &mut report.config_files),
    ] {
        let Some(target_dir) = target else { continue };
        for (rel_path, bytes) in &extracted {
            if let Some(rel) = rel_path.strip_prefix(prefix) {
                if rel.is_empty() {
                    continue;
                }
                let dest = target_dir.join(rel);
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent).map_err(|e| {
                        MailoxError::Internal(format!("failed to create restore dir: {e}"))
                    })?;
                }
                write_private_file(&dest, bytes)?;
                *counter += 1;
            }
        }
    }

    Ok((snapshot, report))
}

/// Retention: keep the newest `keep` archives matching `mailox-backup-*.tar.gz*`
/// in `dir`, delete older ones. Returns how many were deleted. `keep == 0`
/// disables pruning.
pub fn prune_old_backups(dir: &Path, keep: usize) -> Result<usize> {
    if keep == 0 || !dir.is_dir() {
        return Ok(0);
    }
    let mut archives: Vec<(std::time::SystemTime, PathBuf)> = Vec::new();
    for entry in fs::read_dir(dir)
        .map_err(|e| MailoxError::Internal(format!("failed to list backup dir: {e}")))?
    {
        let entry =
            entry.map_err(|e| MailoxError::Internal(format!("failed to list backup dir: {e}")))?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("mailox-backup-") && name.contains(".tar.gz") {
            let modified = entry
                .metadata()
                .and_then(|m| m.modified())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH);
            archives.push((modified, entry.path()));
        }
    }
    archives.sort_by_key(|archive| std::cmp::Reverse(archive.0));
    let mut deleted = 0;
    for (_, path) in archives.into_iter().skip(keep) {
        if fs::remove_file(&path).is_ok() {
            deleted += 1;
        }
    }
    Ok(deleted)
}

/// True when the newest archive in `dir` is younger than `interval_hours`
/// (used to avoid a backup on every scheduler tick).
pub fn backup_is_fresh(dir: &Path, interval_hours: u64) -> bool {
    if interval_hours == 0 {
        return false;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    let mut newest: Option<std::time::SystemTime> = None;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("mailox-backup-") && name.contains(".tar.gz") {
            if let Ok(modified) = entry.metadata().and_then(|m| m.modified()) {
                newest = Some(newest.map_or(modified, |n| n.max(modified)));
            }
        }
    }
    newest.is_some_and(|t| {
        t.elapsed()
            .is_ok_and(|age| age.as_secs() < interval_hours.saturating_mul(3600))
    })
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
    let read_dir = match fs::read_dir(dir) {
        Ok(rd) => rd,
        Err(e) => {
            // One unreadable directory (e.g. a root-owned leftover in the
            // config tree) must not fail the whole scheduled backup.
            tracing::warn!(path = %dir.display(), error = %e, "backup: skipping unreadable directory");
            return Ok(());
        }
    };
    for entry_res in read_dir {
        let entry = match entry_res {
            Ok(e) => e,
            Err(e) => {
                tracing::warn!(dir = %dir.display(), error = %e, "backup: skipping unreadable directory entry");
                continue;
            }
        };
        let path = entry.path();
        let file_type = match entry.file_type() {
            Ok(ft) => ft,
            Err(e) => {
                tracing::warn!(path = %path.display(), error = %e, "backup: skipping unstatable entry");
                continue;
            }
        };
        if file_type.is_symlink() {
            // Never follow symlinks out of a backed-up tree.
            continue;
        }
        if path.is_dir() {
            collect_dir_files(root, &path, prefix, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)
                .map_err(|e| MailoxError::Internal(format!("strip_prefix failed: {e}")))?;
            let key = format!("{prefix}/{}", rel.to_string_lossy());
            match fs::read(&path) {
                Ok(bytes) => {
                    out.insert(key, bytes);
                }
                Err(e) => {
                    tracing::warn!(path = %path.display(), error = %e, "backup: skipping unreadable file");
                }
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot() -> BackupStateSnapshot {
        BackupStateSnapshot {
            version: 2,
            created_at: Utc::now(),
            hostname: "mail.example.com".into(),
            ..Default::default()
        }
    }

    #[test]
    fn backup_and_restore_roundtrip_verifies_checksums() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let cert_src = tmp.path().join("certs_src/example.com");
        fs::create_dir_all(&cert_src).expect("mkdir");
        fs::write(cert_src.join("fullchain.pem"), b"CERT-DATA").expect("write cert");

        let archive = tmp.path().join("mailox-backup.tar.gz");
        let report =
            create_backup_archive(&archive, &snapshot(), Some(&tmp.path().join("certs_src")))
                .expect("backup");
        assert!(report.total_bytes > 0);
        assert_eq!(report.manifest.files_sha256.len(), 2);
        assert!(!report.encrypted);

        let cert_dst = tmp.path().join("certs_restored");
        let (restored, count) = restore_backup_archive(&archive, Some(&cert_dst)).expect("restore");
        assert_eq!(restored.hostname, "mail.example.com");
        assert_eq!(count, 1);
        assert_eq!(
            fs::read(cert_dst.join("example.com/fullchain.pem")).expect("read restored"),
            b"CERT-DATA"
        );
    }

    #[test]
    fn encrypted_backup_with_mail_dav_config_trees_roundtrips() {
        let tmp = tempfile::tempdir().expect("tempdir");
        for (tree, file, data) in [
            ("mail_src/alice/cur", "msg1", &b"MAIL-DATA"[..]),
            ("dav_src/cal", "event.ics", &b"ICS-DATA"[..]),
            ("config_src", "mxwire.toml", &b"CFG"[..]),
        ] {
            let dir = tmp.path().join(tree);
            fs::create_dir_all(&dir).expect("mkdir");
            fs::write(dir.join(file), data).expect("write");
        }
        let archive = tmp.path().join("mailox-backup-enc.tar.gz");
        let options = BackupOptions {
            extra_dirs: vec![
                ("mail".into(), tmp.path().join("mail_src")),
                ("dav".into(), tmp.path().join("dav_src")),
                ("config".into(), tmp.path().join("config_src")),
            ],
            passphrase: Some("correct horse battery".into()),
        };
        let report =
            create_backup_archive_with_options(&archive, &snapshot(), &options).expect("backup");
        assert!(report.encrypted);
        assert_eq!(report.manifest.included_trees.len(), 3);
        // Ciphertext must not leak plaintext markers.
        let raw = fs::read(&archive).expect("read archive");
        assert!(raw.starts_with(ENCRYPTED_MAGIC));
        assert!(!raw.windows(9).any(|w| w == b"MAIL-DATA"));

        // No passphrase / wrong passphrase both fail.
        let no_pass = RestoreTargets::default();
        assert!(restore_backup_archive_with_targets(&archive, &no_pass).is_err());
        let wrong = RestoreTargets {
            passphrase: Some("wrong".into()),
            ..Default::default()
        };
        assert!(restore_backup_archive_with_targets(&archive, &wrong).is_err());

        let targets = RestoreTargets {
            mail_dir: Some(tmp.path().join("mail_dst")),
            dav_dir: Some(tmp.path().join("dav_dst")),
            config_dir: Some(tmp.path().join("config_dst")),
            passphrase: Some("correct horse battery".into()),
            ..Default::default()
        };
        let (_, files) = restore_backup_archive_with_targets(&archive, &targets).expect("restore");
        assert_eq!(files.mail_files, 1);
        assert_eq!(files.dav_files, 1);
        assert_eq!(files.config_files, 1);
        assert_eq!(
            fs::read(tmp.path().join("mail_dst/alice/cur/msg1")).expect("mail"),
            b"MAIL-DATA"
        );
    }

    #[test]
    fn retention_prunes_oldest_archives() {
        let tmp = tempfile::tempdir().expect("tempdir");
        for i in 0..5 {
            let path = tmp
                .path()
                .join(format!("mailox-backup-2026010{i}-000000.tar.gz"));
            fs::write(&path, b"x").expect("write");
            // Stagger mtimes via filetime-free approach: sleep is slow, so
            // rely on creation order being non-decreasing; set explicit
            // times with utimensat through std is unavailable, therefore
            // just check count semantics.
        }
        fs::write(tmp.path().join("unrelated.txt"), b"x").expect("write");
        let deleted = prune_old_backups(tmp.path(), 2).expect("prune");
        assert_eq!(deleted, 3);
        assert!(tmp.path().join("unrelated.txt").exists());
        assert_eq!(prune_old_backups(tmp.path(), 0).expect("disabled"), 0);
    }
    #[test]
    fn backup_skips_unreadable_files_instead_of_failing() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = tempfile::tempdir().expect("tempdir");
        let src = tmp.path().join("config_src");
        fs::create_dir_all(&src).expect("mkdir");
        fs::write(src.join("good.toml"), b"CFG").expect("write good");
        let bad = src.join("root-owned.bak");
        fs::write(&bad, b"SECRET").expect("write bad");
        fs::set_permissions(&bad, fs::Permissions::from_mode(0o000)).expect("chmod");
        if fs::read(&bad).is_ok() {
            // Running as root: permission bits do not block reads.
            return;
        }
        let archive = tmp.path().join("mailox-backup-skip.tar.gz");
        let options = BackupOptions {
            extra_dirs: vec![("config".into(), src)],
            passphrase: None,
        };
        let report = create_backup_archive_with_options(&archive, &snapshot(), &options)
            .expect("backup must succeed despite one unreadable file");
        assert!(report
            .manifest
            .files_sha256
            .contains_key("config/good.toml"));
        assert!(!report
            .manifest
            .files_sha256
            .contains_key("config/root-owned.bak"));
        let _ = fs::set_permissions(&bad, fs::Permissions::from_mode(0o600));
    }
}
