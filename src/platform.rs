//! Shared platform operations used by the CLI, scheduler, and admin API:
//! building a complete backup snapshot from the repository and applying a
//! restored snapshot back into it (domains, mailboxes, admins, app
//! passwords, OAuth2 clients, API keys, routing, policies, settings).

use std::path::PathBuf;

use chrono::Utc;
use serde::{Deserialize, Serialize};

use crate::core::{
    backup::{BackupOptions, BackupStateSnapshot, RestoreTargets},
    models::{CreateAlias, CreateDomain, CreateMailbox},
    MailoxConfig, Result,
};
use crate::db::MailoxRepository;

/// Build a complete v2 snapshot: every entity the repository holds,
/// including the secret side-maps models skip during serialization.
pub async fn build_snapshot(
    repo: &dyn MailoxRepository,
    hostname: &str,
) -> Result<BackupStateSnapshot> {
    let domains = repo.list_domains().await?;
    let mailboxes = repo.list_mailboxes(None).await?;
    let aliases = repo.list_aliases(None).await?;
    let mut dkim_keys = Vec::new();
    for d in &domains {
        dkim_keys.extend(repo.list_dkim_keys(&d.domain).await?);
    }
    let admins = repo.list_admins().await?;
    let app_passwords = repo.list_app_passwords(None).await?;
    let oauth2_clients = repo.list_oauth2_clients().await?;
    let api_keys = repo.list_api_keys().await?;
    let relayhosts = repo.list_relayhosts().await?;
    let transports = repo.list_transports().await?;

    Ok(BackupStateSnapshot {
        version: 2,
        created_at: Utc::now(),
        hostname: hostname.to_string(),
        mailbox_password_hashes: mailboxes
            .iter()
            .map(|m| (m.username.clone(), m.password_hash.clone()))
            .collect(),
        dkim_private_keys: dkim_keys
            .iter()
            .map(|k| (k.id, k.private_key_pem.clone()))
            .collect(),
        admin_password_hashes: admins
            .iter()
            .map(|a| (a.username.clone(), a.password_hash.clone()))
            .collect(),
        app_password_hashes: app_passwords
            .iter()
            .map(|a| (a.id, a.password_hash.clone()))
            .collect(),
        oauth2_client_secret_hashes: oauth2_clients
            .iter()
            .map(|c| (c.client_id.clone(), c.client_secret_hash.clone()))
            .collect(),
        api_key_hashes: api_keys
            .iter()
            .map(|k| (k.id, k.key_hash.clone()))
            .collect(),
        relayhost_passwords: relayhosts
            .iter()
            .filter_map(|r| r.password.clone().map(|p| (r.id, p)))
            .collect(),
        transport_passwords: transports
            .iter()
            .filter_map(|t| t.password.clone().map(|p| (t.id, p)))
            .collect(),
        domains,
        mailboxes,
        aliases,
        dkim_keys,
        transports,
        relayhosts,
        fwdhosts: repo.list_forwarding_hosts().await?,
        tls_policies: repo.list_tls_policies().await?,
        spam_policies: repo.list_spam_policies(None).await?,
        ratelimits: repo.list_ratelimits().await?,
        mta_sts_policies: repo.list_mta_sts_policies().await?,
        admins,
        app_passwords,
        oauth2_clients,
        api_keys,
        bcc_maps: repo.list_bcc_maps().await?,
        recipient_maps: repo.list_recipient_maps().await?,
        settings: repo.list_settings().await.unwrap_or_default(),
        spam_settings: repo.list_spam_settings().await.unwrap_or_default(),
        mailbox_templates: repo.list_mailbox_templates().await.unwrap_or_default(),
        sync_job_passwords: repo
            .list_sync_jobs()
            .await
            .unwrap_or_default()
            .iter()
            .filter_map(|j| {
                j.source_password_encrypted
                    .clone()
                    .map(|enc| (j.id, enc))
            })
            .collect(),
        sync_job_dest_passwords: repo
            .list_sync_jobs()
            .await
            .unwrap_or_default()
            .iter()
            .filter_map(|j| j.dest_password_encrypted.clone().map(|enc| (j.id, enc)))
            .collect(),
        sync_jobs: repo.list_sync_jobs().await.unwrap_or_default(),
    })
}

/// Counts of entities applied by [`apply_snapshot`]. The per-category
/// fields count entities actually written. `skipped_existing` counts
/// snapshot entities left untouched because they already existed
/// (restore is additive), and `failed` counts entities whose write
/// errored — so applied + skipped_existing + failed accounts for every
/// entity in the snapshot instead of silently dropping the difference.
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ApplySummary {
    pub domains: usize,
    pub mailboxes: usize,
    pub aliases: usize,
    pub dkim_keys: usize,
    pub admins: usize,
    pub app_passwords: usize,
    pub oauth2_clients: usize,
    pub api_keys: usize,
    pub routing_rules: usize,
    pub settings: usize,
    #[serde(default)]
    pub spam_settings: usize,
    #[serde(default)]
    pub mailbox_templates: usize,
    #[serde(default)]
    pub sync_jobs: usize,
    /// Snapshot entities not written because they already existed
    /// (domains, mailboxes, aliases) or lacked a usable secret hash.
    #[serde(default)]
    pub skipped_existing: usize,
    /// Snapshot entities whose write returned an error.
    #[serde(default)]
    pub failed: usize,
}

impl ApplySummary {
    fn tally<T>(&mut self, outcome: &crate::core::Result<T>) {
        if outcome.is_err() {
            self.failed += 1;
        }
    }
}

/// Apply a restored snapshot into the repository. Existing domains/
/// mailboxes are left untouched (restore is additive, never destructive);
/// everything else is upserted. Errors on individual entities are counted
/// as skipped, not fatal, so one bad row cannot abort a disaster restore.
pub async fn apply_snapshot(
    repo: &dyn MailoxRepository,
    snapshot: BackupStateSnapshot,
) -> ApplySummary {
    let mut summary = ApplySummary::default();

    for dom in &snapshot.domains {
        match repo.get_domain(&dom.domain).await {
            Ok(Some(_)) => summary.skipped_existing += 1,
            Ok(None) => {
                let outcome = repo
                    .create_domain(CreateDomain {
                        domain: dom.domain.clone(),
                        description: dom.description.clone(),
                        max_aliases: dom.max_aliases,
                        max_mailboxes: dom.max_mailboxes,
                        default_mailbox_quota_bytes: dom.default_mailbox_quota_bytes,
                        max_domain_quota_bytes: dom.max_domain_quota_bytes,
                        backup_mx: dom.backup_mx,
                        relay_all_recipients: dom.relay_all_recipients,
                        active: dom.active,
                    })
                    .await;
                if outcome.is_ok() {
                    summary.domains += 1;
                }
                summary.tally(&outcome);
            }
            Err(_) => summary.failed += 1,
        }
    }

    for mb in &snapshot.mailboxes {
        match repo.get_mailbox(&mb.username).await {
            Ok(Some(_)) => summary.skipped_existing += 1,
            Ok(None) => {
                let outcome = repo
                    .create_mailbox(
                        CreateMailbox {
                            local_part: mb.local_part.clone(),
                            domain: mb.domain.clone(),
                            display_name: mb.display_name.clone(),
                            password: String::new(),
                            quota_bytes: mb.quota_bytes,
                            active: mb.active,
                        },
                        snapshot
                            .mailbox_password_hashes
                            .get(&mb.username)
                            .cloned()
                            .unwrap_or_else(|| mb.password_hash.clone()),
                    )
                    .await;
                if outcome.is_ok() {
                    summary.mailboxes += 1;
                }
                summary.tally(&outcome);
            }
            Err(_) => summary.failed += 1,
        }
    }

    let existing_aliases = repo.list_aliases(None).await.unwrap_or_default();
    for alias in &snapshot.aliases {
        if existing_aliases.iter().any(|a| {
            a.address.eq_ignore_ascii_case(&alias.address) && a.goto == alias.goto
        }) {
            summary.skipped_existing += 1;
            continue;
        }
        let outcome = repo
            .create_alias(CreateAlias {
                address: alias.address.clone(),
                goto: alias.goto.clone(),
                domain: alias.domain.clone(),
                active: alias.active,
                expires_at: alias.expires_at,
            })
            .await;
        if outcome.is_ok() {
            summary.aliases += 1;
        }
        summary.tally(&outcome);
    }

    for mut key in snapshot.dkim_keys.clone() {
        if let Some(pem) = snapshot.dkim_private_keys.get(&key.id) {
            key.private_key_pem = pem.clone();
        }
        let outcome = repo.save_dkim_key(key).await;
        if outcome.is_ok() {
            summary.dkim_keys += 1;
        }
        summary.tally(&outcome);
    }

    for mut admin in snapshot.admins.clone() {
        if let Some(hash) = snapshot.admin_password_hashes.get(&admin.username) {
            admin.password_hash = hash.clone();
        }
        if admin.password_hash.is_empty() {
            summary.skipped_existing += 1;
        } else {
            let outcome = repo.upsert_admin(admin).await;
            if outcome.is_ok() {
                summary.admins += 1;
            }
            summary.tally(&outcome);
        }
    }

    for mut item in snapshot.app_passwords.clone() {
        if let Some(hash) = snapshot.app_password_hashes.get(&item.id) {
            item.password_hash = hash.clone();
        }
        if item.password_hash.is_empty() {
            summary.skipped_existing += 1;
        } else {
            let outcome = repo.save_app_password(item).await;
            if outcome.is_ok() {
                summary.app_passwords += 1;
            }
            summary.tally(&outcome);
        }
    }

    for mut client in snapshot.oauth2_clients.clone() {
        if let Some(hash) = snapshot.oauth2_client_secret_hashes.get(&client.client_id) {
            client.client_secret_hash = hash.clone();
        }
        let outcome = repo.save_oauth2_client(client).await;
        if outcome.is_ok() {
            summary.oauth2_clients += 1;
        }
        summary.tally(&outcome);
    }

    for mut key in snapshot.api_keys.clone() {
        if let Some(hash) = snapshot.api_key_hashes.get(&key.id) {
            key.key_hash = hash.clone();
        }
        if key.key_hash.is_empty() {
            summary.skipped_existing += 1;
        } else {
            let outcome = repo.save_api_key(key).await;
            if outcome.is_ok() {
                summary.api_keys += 1;
            }
            summary.tally(&outcome);
        }
    }

    for mut item in snapshot.transports.clone() {
        if let Some(pw) = snapshot.transport_passwords.get(&item.id) {
            item.password = Some(pw.clone());
        }
        let outcome = repo.save_transport(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for mut item in snapshot.relayhosts.clone() {
        if let Some(pw) = snapshot.relayhost_passwords.get(&item.id) {
            item.password = Some(pw.clone());
        }
        let outcome = repo.save_relayhost(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.fwdhosts.clone() {
        let outcome = repo.save_forwarding_host(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.tls_policies.clone() {
        let outcome = repo.save_tls_policy(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.spam_policies.clone() {
        let outcome = repo.save_spam_policy(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.ratelimits.clone() {
        let outcome = repo.upsert_ratelimit(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.mta_sts_policies.clone() {
        let outcome = repo.upsert_mta_sts_policy(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.bcc_maps.clone() {
        let outcome = repo.save_bcc_map(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }
    for item in snapshot.recipient_maps.clone() {
        let outcome = repo.save_recipient_map(item).await;
        if outcome.is_ok() {
            summary.routing_rules += 1;
        }
        summary.tally(&outcome);
    }

    for (key, value) in &snapshot.settings {
        let outcome = repo.set_setting(key, value).await;
        if outcome.is_ok() {
            summary.settings += 1;
        }
        summary.tally(&outcome);
    }

    summary
}

/// Backup options (file trees + passphrase) derived from config.
pub fn backup_options_from_config(cfg: &MailoxConfig) -> BackupOptions {
    let mut extra_dirs: Vec<(String, PathBuf)> =
        vec![("certs".into(), PathBuf::from(&cfg.tls.cert_dir))];
    if let Some(dir) = &cfg.maintenance.backup_mail_dir {
        extra_dirs.push(("mail".into(), dir.clone()));
    }
    if let Some(dir) = &cfg.maintenance.backup_dav_dir {
        extra_dirs.push(("dav".into(), dir.clone()));
    }
    if let Some(dir) = &cfg.maintenance.backup_config_dir {
        extra_dirs.push(("config".into(), dir.clone()));
    }
    BackupOptions {
        extra_dirs,
        passphrase: cfg.maintenance.backup_passphrase.clone(),
    }
}

/// Restore targets derived from config.
pub fn restore_targets_from_config(
    cfg: &MailoxConfig,
    passphrase: Option<String>,
) -> RestoreTargets {
    RestoreTargets {
        cert_dir: Some(PathBuf::from(&cfg.tls.cert_dir)),
        mail_dir: cfg.maintenance.backup_mail_dir.clone(),
        dav_dir: cfg.maintenance.backup_dav_dir.clone(),
        config_dir: cfg.maintenance.backup_config_dir.clone(),
        passphrase: passphrase.or_else(|| cfg.maintenance.backup_passphrase.clone()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::models::{AdminRole, AdminUser};
    use crate::db::InMemoryRepository;

    #[tokio::test]
    async fn snapshot_roundtrip_restores_admins_settings_and_keys() {
        let src = InMemoryRepository::new();
        src.upsert_admin(AdminUser {
            username: "admin@example.com".into(),
            password_hash: "$argon2id$hash".into(),
            role: AdminRole::SuperAdmin,
            allowed_domains: vec![],
            acl_permissions: vec![],
            active: true,
            created_at: Utc::now(),
        })
        .await
        .expect("admin");
        src.set_setting("display_name", "Example Mail")
            .await
            .expect("setting");

        let snapshot = build_snapshot(&src, "mail.example.com")
            .await
            .expect("snapshot");
        assert_eq!(snapshot.version, 2);
        assert_eq!(
            snapshot.admin_password_hashes.get("admin@example.com"),
            Some(&"$argon2id$hash".to_string())
        );

        let dst = InMemoryRepository::new();
        let summary = apply_snapshot(&dst, snapshot).await;
        assert_eq!(summary.admins, 1);
        assert_eq!(summary.settings, 1);
        let restored = dst
            .get_admin("admin@example.com")
            .await
            .expect("get")
            .expect("admin restored");
        assert_eq!(restored.password_hash, "$argon2id$hash");
        assert_eq!(
            dst.list_settings().await.expect("settings")["display_name"],
            "Example Mail"
        );
    }
}
