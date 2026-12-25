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
    })
}

/// Counts of entities applied by [`apply_snapshot`].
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
        if matches!(repo.get_domain(&dom.domain).await, Ok(None))
            && repo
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
                .await
                .is_ok()
        {
            summary.domains += 1;
        }
    }

    for mb in &snapshot.mailboxes {
        if matches!(repo.get_mailbox(&mb.username).await, Ok(None))
            && repo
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
                .await
                .is_ok()
        {
            summary.mailboxes += 1;
        }
    }

    for alias in &snapshot.aliases {
        if repo
            .create_alias(CreateAlias {
                address: alias.address.clone(),
                goto: alias.goto.clone(),
                domain: alias.domain.clone(),
                active: alias.active,
                expires_at: alias.expires_at,
            })
            .await
            .is_ok()
        {
            summary.aliases += 1;
        }
    }

    for mut key in snapshot.dkim_keys.clone() {
        if let Some(pem) = snapshot.dkim_private_keys.get(&key.id) {
            key.private_key_pem = pem.clone();
        }
        if repo.save_dkim_key(key).await.is_ok() {
            summary.dkim_keys += 1;
        }
    }

    for mut admin in snapshot.admins.clone() {
        if let Some(hash) = snapshot.admin_password_hashes.get(&admin.username) {
            admin.password_hash = hash.clone();
        }
        if !admin.password_hash.is_empty() && repo.upsert_admin(admin).await.is_ok() {
            summary.admins += 1;
        }
    }

    for mut item in snapshot.app_passwords.clone() {
        if let Some(hash) = snapshot.app_password_hashes.get(&item.id) {
            item.password_hash = hash.clone();
        }
        if !item.password_hash.is_empty() && repo.save_app_password(item).await.is_ok() {
            summary.app_passwords += 1;
        }
    }

    for mut client in snapshot.oauth2_clients.clone() {
        if let Some(hash) = snapshot.oauth2_client_secret_hashes.get(&client.client_id) {
            client.client_secret_hash = hash.clone();
        }
        if repo.save_oauth2_client(client).await.is_ok() {
            summary.oauth2_clients += 1;
        }
    }

    for mut key in snapshot.api_keys.clone() {
        if let Some(hash) = snapshot.api_key_hashes.get(&key.id) {
            key.key_hash = hash.clone();
        }
        if !key.key_hash.is_empty() && repo.save_api_key(key).await.is_ok() {
            summary.api_keys += 1;
        }
    }

    for mut item in snapshot.transports.clone() {
        if let Some(pw) = snapshot.transport_passwords.get(&item.id) {
            item.password = Some(pw.clone());
        }
        if repo.save_transport(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for mut item in snapshot.relayhosts.clone() {
        if let Some(pw) = snapshot.relayhost_passwords.get(&item.id) {
            item.password = Some(pw.clone());
        }
        if repo.save_relayhost(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.fwdhosts.clone() {
        if repo.save_forwarding_host(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.tls_policies.clone() {
        if repo.save_tls_policy(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.spam_policies.clone() {
        if repo.save_spam_policy(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.ratelimits.clone() {
        if repo.upsert_ratelimit(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.mta_sts_policies.clone() {
        if repo.upsert_mta_sts_policy(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.bcc_maps.clone() {
        if repo.save_bcc_map(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }
    for item in snapshot.recipient_maps.clone() {
        if repo.save_recipient_map(item).await.is_ok() {
            summary.routing_rules += 1;
        }
    }

    for (key, value) in &snapshot.settings {
        if repo.set_setting(key, value).await.is_ok() {
            summary.settings += 1;
        }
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
