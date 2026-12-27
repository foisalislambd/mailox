use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::core::error::{MailoxError, Result};

/// Top-level Mailox configuration loaded from TOML with environment variable overrides.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct MailoxConfig {
    pub server: ServerConfig,
    pub database: DatabaseConfig,
    pub cache: CacheConfig,
    pub tls: TlsConfig,
    pub guard: GuardConfig,
    pub engines: EnginesConfig,
    pub scheduler: SchedulerConfig,
    pub alerts: AlertsConfig,
    pub maintenance: MaintenanceConfig,
    pub mta_sts: MtaStsConfig,
    pub oauth2: OAuth2Config,
    pub identity: IdentityConfig,
    pub logs: LogsConfig,
    pub sync: SyncConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerConfig {
    pub hostname: String,
    pub display_name: String,
    pub bind_http: String,
    pub bind_https: String,
    pub public_url: String,
    pub admin_email: String,
    /// Public IPv4 of this server, shown in the DNS records page (A record).
    pub public_ip: Option<String>,
    /// Public IPv6 of this server (env MAILOX_SERVER_IPV6). When set — or
    /// auto-detected — the DNS page also shows optional AAAA + IPv6 PTR
    /// rows, Mailcow-style. None hides the IPv6 rows.
    pub server_ipv6: Option<String>,
    /// CIDRs of reverse proxies (Traefik) whose X-Forwarded-For header is
    /// trusted for the real client IP. Direct peers outside these CIDRs
    /// cannot spoof their IP via forwarded headers.
    pub trusted_proxy_cidrs: Vec<String>,
    /// First-boot super-admin password (env MAILOX_ADMIN_PASSWORD); seeds
    /// an admin account named by admin_email when no admins exist.
    #[serde(skip_serializing)]
    pub admin_password: Option<String>,
    pub bootstrap_api_key: Option<String>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            hostname: "mail.example.com".to_string(),
            display_name: "Mailox Mail Server".to_string(),
            bind_http: "0.0.0.0:8080".to_string(),
            bind_https: "0.0.0.0:8443".to_string(),
            public_url: "https://mail.example.com".to_string(),
            admin_email: "postmaster@example.com".to_string(),
            public_ip: None,
            server_ipv6: None,
            trusted_proxy_cidrs: vec![
                "127.0.0.1/32".to_string(),
                "::1/128".to_string(),
                // Docker bridge networks (Traefik container peer address).
                "172.16.0.0/12".to_string(),
            ],
            admin_password: None,
            bootstrap_api_key: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct DatabaseConfig {
    pub url: String,
    pub max_connections: u32,
    pub min_connections: u32,
    pub connect_timeout_secs: u64,
}

impl Default for DatabaseConfig {
    fn default() -> Self {
        Self {
            url: "postgres://mailox:mailox@127.0.0.1:5432/mailox".to_string(),
            max_connections: 20,
            min_connections: 2,
            connect_timeout_secs: 10,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct CacheConfig {
    pub url: String,
    pub key_prefix: String,
}

impl Default for CacheConfig {
    fn default() -> Self {
        Self {
            url: "redis://127.0.0.1:6379/0".to_string(),
            key_prefix: "mailox".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct TlsConfig {
    pub enabled: bool,
    pub acme_enabled: bool,
    pub acme_directory_url: String,
    pub acme_email: String,
    pub cert_dir: String,
    pub domains: Vec<String>,
    pub renew_before_days: u32,
    /// Serve HTTPS directly from mailox (SNI multi-cert) on
    /// `server.bind_https`. Off by default: the compose deployment
    /// terminates TLS at the Traefik edge proxy instead.
    pub https_enabled: bool,
    /// Per-domain SNI certificates in addition to the
    /// `<cert_dir>/<domain>/{fullchain,privkey}.pem` layout. `domain`
    /// may be a wildcard (`*.example.com`).
    pub sni_certs: Vec<SniCertConfig>,
    /// SNI name whose certificate is served when the client sends no
    /// (or an unknown) server name. Defaults to `server.hostname`'s
    /// certificate when loaded, else the first loaded certificate.
    pub default_domain: Option<String>,
}

/// One explicit per-domain SNI certificate (see [`TlsConfig::sni_certs`]).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SniCertConfig {
    pub domain: String,
    pub cert_path: PathBuf,
    pub key_path: PathBuf,
}

impl Default for TlsConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            acme_enabled: false,
            acme_directory_url: "https://acme-v02.api.letsencrypt.org/directory".to_string(),
            acme_email: "postmaster@example.com".to_string(),
            cert_dir: "./certs".to_string(),
            domains: vec!["mail.example.com".to_string()],
            renew_before_days: 30,
            https_enabled: false,
            sni_certs: Vec::new(),
            default_domain: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct GuardConfig {
    pub enabled: bool,
    pub max_failures: u32,
    pub window_secs: u64,
    pub ban_duration_secs: u64,
    pub whitelist_cidrs: Vec<String>,
    /// Publish bans to the host firewall via the nftables agent
    /// (`deploy/mailox-fail2ban-agent.py`). Off by default: bans then
    /// only gate the panel/API and engine guard checks. The agent is
    /// the only component that touches nftables; mailox itself never
    /// runs as root or shells out to `nft`.
    pub firewall_enabled: bool,
    /// nftables table the agent owns (`inet <table>`). The agent only
    /// ever creates/replaces this table.
    pub firewall_table: String,
    /// Destination TCP ports banned IPs are dropped on. Mail ports by
    /// default; add 80/443 only if you also want panel lockout (make
    /// sure your own IP is in `whitelist_cidrs` first).
    pub firewall_ports: Vec<u16>,
}

impl Default for GuardConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            max_failures: 10,
            window_secs: 600,
            ban_duration_secs: 3600,
            whitelist_cidrs: vec!["127.0.0.1/32".to_string(), "::1/128".to_string()],
            firewall_enabled: false,
            firewall_table: "mailox".to_string(),
            firewall_ports: vec![25, 465, 587, 143, 993, 995, 4190],
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct EnginesConfig {
    pub smtp: SmtpEngineConfig,
    pub store: MailStoreEngineConfig,
    pub spam: SpamEngineConfig,
    pub dav: DavEngineConfig,
    pub live_mode: bool,
    pub mxwire_smtp_addr: String,
    pub mxwire_queue_dir: PathBuf,
    pub mxwire_config_dir: PathBuf,
    pub dovecrate_lmtp_addr: String,
    pub dovecrate_imap_addr: String,
    pub dovecrate_jmap_url: String,
    /// dovecrate ManageSieve listener (`MAILOX_DOVECRATE_MANAGESIEVE_ADDR`),
    /// used to push per-mailbox Sieve scripts (filters + vacation).
    pub dovecrate_managesieve_addr: String,
    pub mxshield_http_url: String,
    pub davbay_http_url: String,
    pub request_timeout_secs: u64,
    /// Postgres URL of dovecrate's own database, for account provisioning
    /// sync (`MAILOX_DOVECRATE_DATABASE_URL`). `None` disables account sync
    /// (operations then error clearly instead of silently succeeding).
    #[serde(skip_serializing)]
    pub dovecrate_database_url: Option<String>,
    /// Template mailox regenerates `mxwire.toml` from
    /// (`MAILOX_MXWIRE_TEMPLATE_PATH`).
    pub mxwire_template_path: PathBuf,
    /// Generated mxwire config mailox writes (`MAILOX_MXWIRE_CONFIG_PATH`).
    pub mxwire_config_path: PathBuf,
    /// File mailox touches to ask the host watcher to restart the engines
    /// (`MAILOX_ENGINE_RESTART_FILE`).
    pub engine_restart_file: PathBuf,
    /// Directory mailox exports DKIM private keys into (`MAILOX_DKIM_DIR`).
    pub dkim_dir: PathBuf,
    /// DKIM directory as mxwire sees it inside its container, used for the
    /// rendered `[dkim] key_path` (`MAILOX_MXWIRE_DKIM_DIR`).
    pub mxwire_dkim_dir: PathBuf,
    /// Shared secret for dovecrate JMAP service auth
    /// (`DOVECRATE_JMAP_SERVICE_SECRET` / `MAILOX_DOVECRATE_JMAP_SERVICE_SECRET`):
    /// mailox sends `Authorization: Bearer <secret>` + `X-Dovecrate-Account`
    /// instead of mailbox passwords. Must match dovecrate's env.
    #[serde(skip_serializing)]
    pub dovecrate_jmap_service_secret: Option<String>,
    /// davbay admin service token (`DAVBAY_SERVICE_TOKEN` / `SERVICE_TOKEN`
    /// / `MAILOX_DAVBAY_SERVICE_TOKEN`) for `POST /admin/principals`.
    #[serde(skip_serializing)]
    pub davbay_service_token: Option<String>,
    /// mxshield API token (`MXSHIELD_API_TOKEN` / `MAILOX_MXSHIELD_API_TOKEN`)
    /// sent as Bearer on scan/learn calls when set.
    #[serde(skip_serializing)]
    pub mxshield_api_token: Option<String>,
    /// SRS domain rendered into mxwire `[srs]` (`MAILOX_SRS_DOMAIN`).
    /// `None` = the mail hostname (`server.hostname`), whose A/MX must
    /// route bounces back to this server.
    pub srs_domain: Option<String>,
}

impl Default for EnginesConfig {
    fn default() -> Self {
        Self {
            smtp: SmtpEngineConfig::default(),
            store: MailStoreEngineConfig::default(),
            spam: SpamEngineConfig::default(),
            dav: DavEngineConfig::default(),
            live_mode: false,
            mxwire_smtp_addr: "127.0.0.1:2525".into(),
            mxwire_queue_dir: PathBuf::from("./data/mxwire/queue"),
            mxwire_config_dir: PathBuf::from("./data/mxwire/config"),
            dovecrate_lmtp_addr: "127.0.0.1:2424".into(),
            dovecrate_imap_addr: "127.0.0.1:1143".into(),
            dovecrate_jmap_url: "http://127.0.0.1:8081".into(),
            dovecrate_managesieve_addr: "127.0.0.1:4190".into(),
            mxshield_http_url: "http://127.0.0.1:11333".into(),
            davbay_http_url: "http://127.0.0.1:8082".into(),
            request_timeout_secs: 10,
            dovecrate_database_url: None,
            mxwire_template_path: PathBuf::from("/opt/mailox/config/mxwire.toml.template"),
            mxwire_config_path: PathBuf::from("/opt/mailox/config/mxwire.toml"),
            engine_restart_file: PathBuf::from("/opt/mailox/config/.restart-engines"),
            dkim_dir: PathBuf::from("/opt/mailox/config/dkim"),
            mxwire_dkim_dir: PathBuf::from("/etc/mxwire/dkim"),
            dovecrate_jmap_service_secret: None,
            davbay_service_token: None,
            mxshield_api_token: None,
            srs_domain: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SmtpEngineConfig {
    pub enabled: bool,
    pub bind_smtp: String,
    pub bind_submission: String,
    pub bind_submissions: String,
    pub max_message_size_bytes: usize,
}

impl Default for SmtpEngineConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            bind_smtp: "0.0.0.0:25".to_string(),
            bind_submission: "0.0.0.0:587".to_string(),
            bind_submissions: "0.0.0.0:465".to_string(),
            max_message_size_bytes: 50 * 1024 * 1024,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MailStoreEngineConfig {
    pub enabled: bool,
    pub bind_imap: String,
    pub bind_imaps: String,
    pub bind_lmtp: String,
    pub bind_pop3s: String,
    pub bind_sieve: String,
    pub data_dir: String,
    pub jmap_enabled: bool,
}

impl Default for MailStoreEngineConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            bind_imap: "0.0.0.0:143".to_string(),
            bind_imaps: "0.0.0.0:993".to_string(),
            bind_lmtp: "127.0.0.1:24".to_string(),
            bind_pop3s: "0.0.0.0:995".to_string(),
            bind_sieve: "0.0.0.0:4190".to_string(),
            data_dir: "./data/maildir".to_string(),
            jmap_enabled: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SpamEngineConfig {
    pub enabled: bool,
    pub reject_threshold: f32,
    pub add_header_threshold: f32,
    pub greylist_enabled: bool,
    pub clamd_address: Option<String>,
}

impl Default for SpamEngineConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            reject_threshold: 15.0,
            add_header_threshold: 6.0,
            greylist_enabled: true,
            clamd_address: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct DavEngineConfig {
    pub enabled: bool,
    pub bind_addr: String,
}

impl Default for DavEngineConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            bind_addr: "127.0.0.1:8081".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SchedulerConfig {
    pub health_check_interval_secs: u64,
    pub quarantine_retention_days: u32,
    pub session_cleanup_interval_secs: u64,
    pub audit_retention_days: u32,
}

impl Default for SchedulerConfig {
    fn default() -> Self {
        Self {
            health_check_interval_secs: 30,
            quarantine_retention_days: 14,
            session_cleanup_interval_secs: 300,
            audit_retention_days: 90,
        }
    }
}

/// Watchdog alert notification targets (Webhook, Pushover, and Email).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct AlertsConfig {
    pub webhook_url: Option<String>,
    pub pushover_api_url: String,
    pub pushover_token: Option<String>,
    pub pushover_user: Option<String>,
    pub alert_email_to: Option<String>,
    pub alert_email_from: String,
    pub cooldown_secs: u64,
}

impl Default for AlertsConfig {
    fn default() -> Self {
        Self {
            webhook_url: None,
            pushover_api_url: "https://api.pushover.net/1/messages.json".into(),
            pushover_token: None,
            pushover_user: None,
            alert_email_to: None,
            alert_email_from: "watchdog@mail.example.com".into(),
            cooldown_secs: 300,
        }
    }
}

/// Background maintenance thresholds and retention settings.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MaintenanceConfig {
    pub quota_warn_percent: u8,
    pub quarantine_retention_days: u32,
    pub quarantine_digest_enabled: bool,
    pub backup_dir: PathBuf,
    pub backup_enabled: bool,
    /// Keep at most this many scheduled/manual archives in backup_dir (0 = keep all).
    pub backup_retention_count: usize,
    /// Minimum hours between scheduled backups.
    pub backup_interval_hours: u64,
    /// Optional passphrase encrypting backup archives (env MAILOX_BACKUP_PASSPHRASE).
    #[serde(skip_serializing)]
    pub backup_passphrase: Option<String>,
    /// Mail store data dir included in backups (dovecrate maildir volume).
    pub backup_mail_dir: Option<PathBuf>,
    /// DAV data dir included in backups (davbay volume).
    pub backup_dav_dir: Option<PathBuf>,
    /// Config dir included in backups (engine configs, DKIM keys, proxy).
    pub backup_config_dir: Option<PathBuf>,
    /// Release-check endpoint for update checks (GitHub releases API shape).
    pub update_check_url: String,
}

impl Default for MaintenanceConfig {
    fn default() -> Self {
        Self {
            quota_warn_percent: 80,
            quarantine_retention_days: 14,
            quarantine_digest_enabled: true,
            backup_dir: PathBuf::from("./data/backups"),
            backup_enabled: false,
            backup_retention_count: 7,
            backup_interval_hours: 24,
            backup_passphrase: None,
            backup_mail_dir: None,
            backup_dav_dir: None,
            backup_config_dir: None,
            update_check_url: "https://api.github.com/repos/foisalislambd/mailox/releases/latest"
                .to_string(),
        }
    }
}

/// Default RFC 8461 MTA-STS policy parameters served at /.well-known/mta-sts.txt.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MtaStsConfig {
    pub default_mode: String,
    pub default_max_age: u64,
}

impl Default for MtaStsConfig {
    fn default() -> Self {
        Self {
            default_mode: "testing".into(),
            default_max_age: 86_400,
        }
    }
}

/// OAuth2/OIDC **provider** settings (mailox as the identity provider
/// for other apps; see `docs/identity.md`). External-IdP login is
/// [`IdentityConfig`].
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct OAuth2Config {
    /// File holding the Ed25519 ID-token signing seed (base64, mode
    /// 0600, created on first boot when set). Without it a fresh key is
    /// generated per restart and previously issued ID tokens stop
    /// verifying against the published JWKS. Env:
    /// `MAILOX_OIDC_SIGNING_KEY_PATH`.
    pub signing_key_path: Option<PathBuf>,
    pub access_token_ttl_secs: i64,
    /// Refresh tokens rotate on every use; this bounds each token.
    pub refresh_token_ttl_days: i64,
}

impl Default for OAuth2Config {
    fn default() -> Self {
        Self {
            signing_key_path: None,
            access_token_ttl_secs: 3600,
            refresh_token_ttl_days: 30,
        }
    }
}

/// External identity provider login (LDAP/AD and/or OIDC, e.g.
/// Keycloak). Both are off by default; local admin/mailbox passwords
/// keep working either way. See `docs/identity.md`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct IdentityConfig {
    pub ldap: LdapConfig,
    pub oidc: OidcLoginConfig,
}

/// LDAP/AD login: service-account search + user bind (or direct
/// user-DN-template bind when `user_dn_template` is set).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct LdapConfig {
    pub enabled: bool,
    /// `ldap://host:389` or `ldaps://host:636`. Plain `ldap://` sends
    /// the bind password unencrypted — use it only on a trusted
    /// network, or `ldaps://` with `ca_cert_path`.
    pub url: String,
    /// PEM CA bundle used to verify `ldaps://` servers. Required for
    /// `ldaps://` (no public roots are bundled).
    pub ca_cert_path: Option<PathBuf>,
    /// Service account DN for the user search. Empty = anonymous search.
    pub bind_dn: String,
    /// Service account password (env `MAILOX_LDAP_BIND_PASSWORD`).
    #[serde(skip_serializing)]
    pub bind_password: Option<String>,
    pub base_dn: String,
    /// Search filter; `{username}` is replaced with the RFC 4515-escaped
    /// login name.
    pub user_filter: String,
    /// Direct-bind mode: DN template with `{username}`, e.g.
    /// `uid={username},ou=people,dc=example,dc=com`. When set, no
    /// service search happens and attributes come from reading the
    /// user's own entry after bind.
    pub user_dn_template: Option<String>,
    pub email_attribute: String,
    pub name_attribute: String,
    /// Attribute listing group DNs (AD: `memberOf`).
    pub group_attribute: String,
    /// Members of this group DN may log in as super-admin (their email
    /// must also match an existing admin account).
    pub admin_group_dn: Option<String>,
    /// Create the mailbox on first successful login when missing.
    pub auto_create_mailbox: bool,
    /// Domains allowed for auto-created mailboxes / external login.
    /// Empty = any hosted domain.
    pub allowed_domains: Vec<String>,
    pub timeout_secs: u64,
}

impl Default for LdapConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            url: "ldap://127.0.0.1:389".to_string(),
            ca_cert_path: None,
            bind_dn: String::new(),
            bind_password: None,
            base_dn: String::new(),
            user_filter: "(|(mail={username})(uid={username})(sAMAccountName={username}))"
                .to_string(),
            user_dn_template: None,
            email_attribute: "mail".to_string(),
            name_attribute: "displayName".to_string(),
            group_attribute: "memberOf".to_string(),
            admin_group_dn: None,
            auto_create_mailbox: false,
            allowed_domains: Vec::new(),
            timeout_secs: 10,
        }
    }
}

/// OIDC relying-party login (Keycloak, Authentik, Entra ID, …) using
/// Authorization Code + PKCE against the issuer's discovery document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct OidcLoginConfig {
    pub enabled: bool,
    /// Issuer URL; discovery is fetched from
    /// `<issuer>/.well-known/openid-configuration`. Must be HTTPS
    /// (loopback HTTP allowed for local testing).
    pub issuer: String,
    pub client_id: String,
    /// Client secret (env `MAILOX_OIDC_LOGIN_CLIENT_SECRET`).
    #[serde(skip_serializing)]
    pub client_secret: Option<String>,
    /// Defaults to `<server.public_url>/api/v1/auth/oidc/callback`.
    pub redirect_uri: Option<String>,
    pub scopes: String,
    pub email_claim: String,
    pub name_claim: String,
    /// Claim holding group names/DNs, when the IdP emits one.
    pub groups_claim: Option<String>,
    /// Members of this group may log in as super-admin (their email
    /// must also match an existing admin account).
    pub admin_group: Option<String>,
    /// Emails allowed to log in as super-admin (must match an existing
    /// admin account).
    pub admin_emails: Vec<String>,
    pub auto_create_mailbox: bool,
    pub allowed_domains: Vec<String>,
}

impl Default for OidcLoginConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            issuer: String::new(),
            client_id: String::new(),
            client_secret: None,
            redirect_uri: None,
            scopes: "openid profile email".to_string(),
            email_claim: "email".to_string(),
            name_claim: "name".to_string(),
            groups_claim: None,
            admin_group: None,
            admin_emails: Vec::new(),
            auto_create_mailbox: false,
            allowed_domains: Vec::new(),
        }
    }
}

/// Live-tail log viewer sources. Only files listed here can be read
/// through the API (super-admin only, secrets redacted); there is no
/// arbitrary-path access.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct LogsConfig {
    pub sources: BTreeMap<String, PathBuf>,
    /// Hard cap on lines returned per request/stream burst.
    pub max_tail_lines: usize,
    /// SSE streams close after this many seconds (client reconnects).
    pub stream_max_secs: u64,
}

impl Default for LogsConfig {
    fn default() -> Self {
        let sources = [
            ("mailox", "/var/log/mailox/mailox.log"),
            ("mxwire", "/var/log/mailox/mxwire.log"),
            ("dovecrate", "/var/log/mailox/dovecrate.log"),
            ("mxshield", "/var/log/mailox/mxshield.log"),
            ("davbay", "/var/log/mailox/davbay.log"),
            ("traefik", "/var/log/mailox/traefik.log"),
        ]
        .into_iter()
        .map(|(name, path)| (name.to_string(), PathBuf::from(path)))
        .collect();
        Self {
            sources,
            max_tail_lines: 1000,
            stream_max_secs: 3600,
        }
    }
}

/// IMAP sync-job (imapsync-style migration) settings.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct SyncConfig {
    /// Passphrase encrypting stored source-mailbox passwords
    /// (env `MAILOX_SYNC_SECRET`). Without it, sync jobs cannot store
    /// a source password: the password must be supplied on each run
    /// and is kept only in memory for that run.
    #[serde(skip_serializing)]
    pub secret: Option<String>,
    /// Destination IMAP uses implicit TLS (993-style) instead of plain.
    pub dest_tls: bool,
    /// Per-message size cap for imported mail (bytes).
    pub max_message_bytes: usize,
}

impl Default for SyncConfig {
    fn default() -> Self {
        Self {
            secret: None,
            dest_tls: false,
            max_message_bytes: 50 * 1024 * 1024,
        }
    }
}

impl MailoxConfig {
    /// Load configuration from a TOML file and apply `MAILOX_*` environment variable overrides.
    pub fn load_from_path(path: impl AsRef<Path>) -> Result<Self> {
        let raw = std::fs::read_to_string(path.as_ref())
            .map_err(|e| MailoxError::Config(format!("failed to read config file: {e}")))?;
        let mut cfg = Self::parse_toml(&raw)?;
        cfg.apply_env_overrides();
        cfg.validate()?;
        Ok(cfg)
    }

    /// Parse configuration from a TOML string.
    pub fn parse_toml(raw: &str) -> Result<Self> {
        let cfg: Self = toml::from_str(raw)
            .map_err(|e| MailoxError::Config(format!("invalid TOML config: {e}")))?;
        cfg.validate()?;
        Ok(cfg)
    }

    /// Apply common environment variable overrides (`MAILOX_DATABASE_URL`, `MAILOX_CACHE_URL`, etc.).
    pub fn apply_env_overrides(&mut self) {
        if let Ok(v) = std::env::var("MAILOX_HOSTNAME") {
            if !v.is_empty() {
                self.server.hostname = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DISPLAY_NAME") {
            if !v.is_empty() {
                self.server.display_name = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BIND_HTTP") {
            if !v.is_empty() {
                self.server.bind_http = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_ADMIN_EMAIL") {
            if !v.is_empty() {
                self.server.admin_email = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_ADMIN_PASSWORD") {
            if !v.is_empty() {
                self.server.admin_password = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_PUBLIC_IP") {
            if !v.is_empty() {
                self.server.public_ip = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_SERVER_IPV6") {
            if !v.is_empty() {
                self.server.server_ipv6 = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_PUBLIC_URL") {
            if !v.is_empty() {
                self.server.public_url = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DATABASE_URL") {
            if !v.is_empty() {
                self.database.url = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_CACHE_URL") {
            if !v.is_empty() {
                self.cache.url = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BOOTSTRAP_API_KEY") {
            if !v.is_empty() {
                self.server.bootstrap_api_key = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXWIRE_SMTP_ADDR") {
            if !v.is_empty() {
                self.engines.mxwire_smtp_addr = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DOVECRATE_LMTP_ADDR") {
            if !v.is_empty() {
                self.engines.dovecrate_lmtp_addr = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DOVECRATE_JMAP_URL") {
            if !v.is_empty() {
                self.engines.dovecrate_jmap_url = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DOVECRATE_MANAGESIEVE_ADDR") {
            if !v.is_empty() {
                self.engines.dovecrate_managesieve_addr = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXSHIELD_HTTP_URL") {
            if !v.is_empty() {
                self.engines.mxshield_http_url = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DAVBAY_HTTP_URL") {
            if !v.is_empty() {
                self.engines.davbay_http_url = v;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_LIVE_ENGINES")
            .or_else(|_| std::env::var("MAILOX_ENGINES_LIVE_MODE"))
        {
            self.engines.live_mode = matches!(v.as_str(), "1" | "true" | "TRUE" | "yes");
        }
        if let Ok(v) = std::env::var("MAILOX_DOVECRATE_DATABASE_URL") {
            if !v.is_empty() {
                self.engines.dovecrate_database_url = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXWIRE_QUEUE_DIR") {
            if !v.is_empty() {
                self.engines.mxwire_queue_dir = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXWIRE_CONFIG_DIR") {
            if !v.is_empty() {
                self.engines.mxwire_config_dir = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXWIRE_TEMPLATE_PATH") {
            if !v.is_empty() {
                self.engines.mxwire_template_path = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXWIRE_CONFIG_PATH") {
            if !v.is_empty() {
                self.engines.mxwire_config_path = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_ENGINE_RESTART_FILE") {
            if !v.is_empty() {
                self.engines.engine_restart_file = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_DKIM_DIR") {
            if !v.is_empty() {
                self.engines.dkim_dir = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_SRS_DOMAIN") {
            if !v.trim().is_empty() {
                self.engines.srs_domain = Some(v.trim().to_ascii_lowercase());
            }
        }
        if let Ok(v) = std::env::var("MAILOX_MXWIRE_DKIM_DIR") {
            if !v.is_empty() {
                self.engines.mxwire_dkim_dir = PathBuf::from(v);
            }
        }
        // Engine service secrets: accept the engine-native env names so one
        // compose .env value feeds both mailox and the engine container.
        for (names, slot) in [
            (
                [
                    "MAILOX_DOVECRATE_JMAP_SERVICE_SECRET",
                    "DOVECRATE_JMAP_SERVICE_SECRET",
                ],
                &mut self.engines.dovecrate_jmap_service_secret,
            ),
            (
                ["MAILOX_DAVBAY_SERVICE_TOKEN", "DAVBAY_SERVICE_TOKEN"],
                &mut self.engines.davbay_service_token,
            ),
            (
                ["MAILOX_MXSHIELD_API_TOKEN", "MXSHIELD_API_TOKEN"],
                &mut self.engines.mxshield_api_token,
            ),
        ] {
            for name in names {
                if let Ok(v) = std::env::var(name) {
                    if !v.trim().is_empty() {
                        *slot = Some(v);
                        break;
                    }
                }
            }
        }
        if let Ok(v) = std::env::var("MAILOX_TRUSTED_PROXIES") {
            let cidrs: Vec<String> = v
                .split(',')
                .map(|c| c.trim().to_string())
                .filter(|c| !c.is_empty())
                .collect();
            if !cidrs.is_empty() {
                self.server.trusted_proxy_cidrs = cidrs;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_PASSPHRASE") {
            if !v.is_empty() {
                self.maintenance.backup_passphrase = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_ENABLED") {
            self.maintenance.backup_enabled = matches!(v.as_str(), "1" | "true" | "TRUE" | "yes");
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_DIR") {
            if !v.is_empty() {
                self.maintenance.backup_dir = PathBuf::from(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_RETENTION") {
            if let Ok(n) = v.parse() {
                self.maintenance.backup_retention_count = n;
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_MAIL_DIR") {
            if !v.is_empty() {
                self.maintenance.backup_mail_dir = Some(PathBuf::from(v));
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_DAV_DIR") {
            if !v.is_empty() {
                self.maintenance.backup_dav_dir = Some(PathBuf::from(v));
            }
        }
        if let Ok(v) = std::env::var("MAILOX_BACKUP_CONFIG_DIR") {
            if !v.is_empty() {
                self.maintenance.backup_config_dir = Some(PathBuf::from(v));
            }
        }
        if let Ok(v) = std::env::var("MAILOX_OIDC_SIGNING_KEY_PATH") {
            if !v.is_empty() {
                self.oauth2.signing_key_path = Some(PathBuf::from(v));
            }
        }
        if let Ok(v) = std::env::var("MAILOX_LDAP_BIND_PASSWORD") {
            if !v.is_empty() {
                self.identity.ldap.bind_password = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_OIDC_LOGIN_CLIENT_SECRET") {
            if !v.is_empty() {
                self.identity.oidc.client_secret = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_SYNC_SECRET") {
            if !v.is_empty() {
                self.sync.secret = Some(v);
            }
        }
        if let Ok(v) = std::env::var("MAILOX_FIREWALL_ENABLED") {
            self.guard.firewall_enabled = matches!(v.as_str(), "1" | "true" | "TRUE" | "yes");
        }
        if let Ok(v) = std::env::var("MAILOX_UPDATE_CHECK_URL") {
            if !v.is_empty() {
                self.maintenance.update_check_url = v;
            }
        }
    }

    /// Validate critical configuration invariants.
    pub fn validate(&self) -> Result<()> {
        if self.server.hostname.trim().is_empty() {
            return Err(MailoxError::Config(
                "server.hostname must not be empty".into(),
            ));
        }
        if self.database.max_connections == 0 {
            return Err(MailoxError::Config(
                "database.max_connections must be greater than 0".into(),
            ));
        }
        if self.guard.max_failures == 0 {
            return Err(MailoxError::Config(
                "guard.max_failures must be greater than 0".into(),
            ));
        }
        if self.engines.spam.add_header_threshold >= self.engines.spam.reject_threshold {
            return Err(MailoxError::Config(
                "engines.spam.add_header_threshold must be less than reject_threshold".into(),
            ));
        }
        if self.guard.firewall_enabled {
            let table_ok = !self.guard.firewall_table.is_empty()
                && self.guard.firewall_table.len() <= 32
                && self
                    .guard
                    .firewall_table
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
            if !table_ok {
                return Err(MailoxError::Config(
                    "guard.firewall_table must be 1-32 chars of [a-z0-9_]".into(),
                ));
            }
            if self.guard.firewall_ports.is_empty() {
                return Err(MailoxError::Config(
                    "guard.firewall_ports must not be empty when firewall bans are enabled".into(),
                ));
            }
        }
        for sni in &self.tls.sni_certs {
            let domain = sni.domain.trim().trim_start_matches("*.");
            if domain.is_empty() || !domain.contains('.') {
                return Err(MailoxError::Config(format!(
                    "tls.sni_certs domain '{}' is not a valid hostname",
                    sni.domain
                )));
            }
        }
        if self.identity.ldap.enabled {
            let url = self.identity.ldap.url.trim();
            if !url.starts_with("ldap://") && !url.starts_with("ldaps://") {
                return Err(MailoxError::Config(
                    "identity.ldap.url must start with ldap:// or ldaps://".into(),
                ));
            }
            if url.starts_with("ldaps://") && self.identity.ldap.ca_cert_path.is_none() {
                return Err(MailoxError::Config(
                    "identity.ldap.ca_cert_path is required for ldaps:// (no public roots are bundled)"
                        .into(),
                ));
            }
            if self.identity.ldap.user_dn_template.is_none()
                && self.identity.ldap.base_dn.trim().is_empty()
            {
                return Err(MailoxError::Config(
                    "identity.ldap.base_dn is required unless user_dn_template is set".into(),
                ));
            }
        }
        if self.identity.oidc.enabled {
            let issuer = self.identity.oidc.issuer.trim();
            let loopback_http = issuer.starts_with("http://127.0.0.1")
                || issuer.starts_with("http://localhost")
                || issuer.starts_with("http://[::1]");
            if !issuer.starts_with("https://") && !loopback_http {
                return Err(MailoxError::Config(
                    "identity.oidc.issuer must be an https:// URL".into(),
                ));
            }
            if self.identity.oidc.client_id.trim().is_empty() {
                return Err(MailoxError::Config(
                    "identity.oidc.client_id must not be empty".into(),
                ));
            }
        }
        if self.maintenance.quota_warn_percent == 0 || self.maintenance.quota_warn_percent > 100 {
            return Err(MailoxError::Config(
                "maintenance.quota_warn_percent must be between 1 and 100".into(),
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_config_is_valid() {
        let cfg = MailoxConfig::default();
        assert!(cfg.validate().is_ok());
        assert_eq!(cfg.server.hostname, "mail.example.com");
        assert!(cfg.guard.enabled);
    }

    #[test]
    fn parse_partial_toml_uses_defaults() {
        let toml = r#"
[server]
hostname = "mx.foisal.org"
bind_http = "127.0.0.1:9000"

[guard]
max_failures = 5
ban_duration_secs = 1800
"#;
        let cfg = MailoxConfig::parse_toml(toml).expect("valid config");
        assert_eq!(cfg.server.hostname, "mx.foisal.org");
        assert_eq!(cfg.server.bind_http, "127.0.0.1:9000");
        assert_eq!(cfg.guard.max_failures, 5);
        assert_eq!(cfg.guard.ban_duration_secs, 1800);
        assert_eq!(cfg.database.max_connections, 20);
    }

    #[test]
    fn invalid_spam_thresholds_fail_validation() {
        let toml = "
[engines.spam]
add_header_threshold = 20.0
reject_threshold = 10.0
";
        let err = MailoxConfig::parse_toml(toml).unwrap_err();
        assert!(err.to_string().contains("add_header_threshold"));
    }
}
