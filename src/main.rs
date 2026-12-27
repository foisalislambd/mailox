//! Mailox CLI & orchestrator server binary: serves the HTTP API, Admin Console,
//! JMAP/DAV Webmail UI, Autodiscover/MTA-STS/ACME endpoints, background scheduler,
//! domain/mailbox/DKIM management, doctor diagnostics, and verified tar.gz backup/restore.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

use anyhow::{Context, Result};
use chrono::Utc;
use clap::{Parser, Subcommand};
use mailox::api::{build_router, AppState};
use mailox::autodiscover::AutodiscoverConfig;
use mailox::core::{
    backup::{
        create_backup_archive_with_options, prune_old_backups, restore_backup_archive_with_targets,
    },
    dkim::generate_dkim_key,
    engines::EngineRegistry,
    models::{CreateDomain, CreateMailbox, DkimAlgorithm},
    oauth2::OidcKeyMaterial,
    password::hash_password,
    MailoxConfig,
};
use mailox::db::{InMemoryRepository, MailoxRepository, PgRepository};
use mailox::guard::{BruteForceGuard, GuardStore, InMemoryGuardStore, RedisGuardStore};
use mailox::scheduler::{HealthWatchdog, JobScheduler, MetricsRegistry};
use mailox::tls::{AcmeChallengeStore, CertificateStore, DynamicSniResolver};
use tokio::sync::watch;
use tracing::{info, warn};
use tracing_subscriber::{
    fmt::MakeWriter, layer::SubscriberExt, util::SubscriberInitExt, EnvFilter,
};

#[derive(Debug, Parser)]
#[command(
    name = "mailox",
    version,
    about = "Mailox — Lightweight, modular Rust alternative to Mailcow"
)]
struct Cli {
    /// Path to mailox.toml configuration file.
    #[arg(short, long, global = true, env = "MAILOX_CONFIG")]
    config: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Debug, Subcommand)]
enum Commands {
    /// Start the Mailox HTTP API, Admin UI, Webmail, Autodiscover, and background scheduler.
    Serve {
        /// Run with in-memory database & guard store (for local development without Postgres/Valkey).
        #[arg(long)]
        in_memory: bool,
    },
    /// Manage hosted mail domains.
    Domain {
        #[command(subcommand)]
        action: DomainAction,
    },
    /// Manage user mailboxes.
    Mailbox {
        #[command(subcommand)]
        action: MailboxAction,
    },
    /// Manage DKIM signing keys.
    Dkim {
        #[command(subcommand)]
        action: DkimAction,
    },
    /// Create a SHA-256-verified tar.gz backup archive of state, DKIM keys, and TLS certs.
    Backup {
        /// Output archive path (e.g. ./mailox-backup.tar.gz).
        #[arg(short, long)]
        output: PathBuf,
        /// Use in-memory empty state instead of connecting to PostgreSQL.
        #[arg(long)]
        in_memory: bool,
    },
    /// Verify and restore state and TLS certificates from a tar.gz backup archive.
    Restore {
        /// Input backup archive path.
        #[arg(short, long)]
        input: PathBuf,
        /// Restore into in-memory repository (dry-run verification) instead of PostgreSQL.
        #[arg(long)]
        in_memory: bool,
    },
    /// Check whether a newer mailox release is available.
    UpdateCheck,
    /// Run configuration, database, cache, and TLS diagnostics.
    Doctor,
    /// Generate an Argon2id password hash.
    HashPassword {
        /// Plaintext password (minimum 8 characters).
        password: String,
    },
}

#[derive(Debug, Subcommand)]
enum DomainAction {
    /// Add a new hosted mail domain to PostgreSQL.
    Add {
        domain: String,
        #[arg(short, long, default_value = "")]
        description: String,
    },
}

#[derive(Debug, Subcommand)]
enum MailboxAction {
    /// Add a new mailbox (e.g. alice@example.com) to PostgreSQL.
    Add {
        email: String,
        #[arg(short, long)]
        password: String,
        #[arg(short, long, default_value = "")]
        name: String,
        #[arg(long, default_value_t = 3072)]
        quota_mb: i64,
    },
}

#[derive(Debug, Subcommand)]
enum DkimAction {
    /// Generate a DKIM keypair (ed25519, rsa2048, or rsa4096) and print its DNS TXT record.
    Generate {
        domain: String,
        #[arg(short, long, default_value = "mailox")]
        selector: String,
        /// Key algorithm: ed25519, rsa2048, or rsa4096.
        #[arg(short, long, default_value = "ed25519")]
        algorithm: String,
        /// Persist the generated key to PostgreSQL.
        #[arg(long)]
        save: bool,
    },
}

/// Append-only log file writer for the panel live-tail viewer.
/// Truncates itself past 20 MiB so the file can never fill the disk;
/// the viewer tails from the end, so a truncation just restarts it.
#[derive(Clone)]
struct LogFileWriter {
    inner: Arc<Mutex<(std::fs::File, u64)>>,
}

impl Write for LogFileWriter {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let (file, written) = &mut *guard;
        if *written > 20 * 1024 * 1024 {
            use std::io::Seek;
            file.set_len(0)?;
            file.seek(std::io::SeekFrom::Start(0))?;
            *written = 0;
        }
        let n = file.write(buf)?;
        *written += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        guard.0.flush()
    }
}

impl<'a> MakeWriter<'a> for LogFileWriter {
    type Writer = Self;

    fn make_writer(&'a self) -> Self::Writer {
        self.clone()
    }
}

/// Stdout logging always; plus the configured `mailox` log file when
/// its directory is writable (the compose deployment mounts a volume
/// at /var/log/mailox), so System → Logs has real lines to tail.
fn init_tracing(cfg: &MailoxConfig) {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let file_layer = cfg.logs.sources.get("mailox").and_then(|path| {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).ok()?;
        }
        let file = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(path)
            .ok()?;
        let size = file.metadata().map_or(0, |m| m.len());
        Some(
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_writer(LogFileWriter {
                    inner: Arc::new(Mutex::new((file, size))),
                }),
        )
    });
    tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer())
        .with(file_layer)
        .init();
}

#[tokio::main]
async fn main() -> Result<()> {
    let cli = Cli::parse();
    let cfg = load_config(cli.config.as_deref())?;
    init_tracing(&cfg);

    match cli.command {
        Commands::Serve { in_memory } => run_server(cfg, in_memory).await,
        Commands::UpdateCheck => {
            let status =
                mailox::core::update::check_for_update(&cfg.maintenance.update_check_url).await?;
            println!("Current version : {}", status.current_version);
            println!(
                "Latest version  : {}",
                status.latest_version.as_deref().unwrap_or("unknown")
            );
            if status.update_available {
                println!(
                    "Update available: {} (run deploy/update.sh to upgrade)",
                    status.release_url.as_deref().unwrap_or("")
                );
            } else {
                println!("Mailox is up to date.");
            }
            Ok(())
        }
        Commands::Doctor => run_doctor(&cfg).await,
        Commands::HashPassword { password } => {
            let hash = hash_password(&password)?;
            println!("{hash}");
            Ok(())
        }
        Commands::Domain { action } => match action {
            DomainAction::Add {
                domain,
                description,
            } => {
                let repo = PgRepository::connect(&cfg.database).await?;
                repo.migrate().await?;
                let created = repo
                    .create_domain(CreateDomain {
                        domain,
                        description,
                        max_aliases: 400,
                        max_mailboxes: 50,
                        default_mailbox_quota_bytes: 3 * 1024 * 1024 * 1024,
                        max_domain_quota_bytes: 50 * 1024 * 1024 * 1024,
                        backup_mx: false,
                        relay_all_recipients: false,
                        active: true,
                    })
                    .await?;
                println!("Created domain: {}", created.domain);
                Ok(())
            }
        },
        Commands::Mailbox { action } => match action {
            MailboxAction::Add {
                email,
                password,
                name,
                quota_mb,
            } => {
                let (local_part, domain) = email
                    .split_once('@')
                    .context("email must be in local@domain format")?;
                let repo = PgRepository::connect(&cfg.database).await?;
                repo.migrate().await?;
                let pw_hash = hash_password(&password)?;
                let created = repo
                    .create_mailbox(
                        CreateMailbox {
                            local_part: local_part.to_string(),
                            domain: domain.to_string(),
                            display_name: name,
                            password: String::new(),
                            quota_bytes: quota_mb * 1024 * 1024,
                            active: true,
                        },
                        pw_hash,
                    )
                    .await?;
                println!("Created mailbox: {}", created.username);
                Ok(())
            }
        },
        Commands::Dkim { action } => match action {
            DkimAction::Generate {
                domain,
                selector,
                algorithm,
                save,
            } => {
                let alg = match algorithm.to_ascii_lowercase().as_str() {
                    "rsa2048" => DkimAlgorithm::Rsa2048,
                    "rsa4096" => DkimAlgorithm::Rsa4096,
                    _ => DkimAlgorithm::Ed25519,
                };
                let key = generate_dkim_key(&domain, &selector, alg)?;
                if save {
                    let repo = PgRepository::connect(&cfg.database).await?;
                    repo.migrate().await?;
                    repo.save_dkim_key(key.clone()).await?;
                }
                println!("Domain   : {}", key.domain);
                println!("Selector : {}", key.selector);
                println!("Algorithm: {:?}", key.algorithm);
                println!(
                    "DNS TXT  : {}._domainkey.{} IN TXT \"{}\"",
                    key.selector, key.domain, key.dns_txt_record
                );
                Ok(())
            }
        },
        Commands::Backup { output, in_memory } => {
            let repo: Arc<dyn MailoxRepository> = if in_memory {
                Arc::new(InMemoryRepository::new())
            } else {
                let pg = PgRepository::connect(&cfg.database).await?;
                pg.migrate().await?;
                Arc::new(pg)
            };
            let report = run_backup(&cfg, repo.as_ref(), &output).await?;
            println!(
                "Backup created: {} ({} files, {} bytes)",
                report.archive_path.display(),
                report.file_count,
                report.total_bytes
            );
            Ok(())
        }
        Commands::Restore { input, in_memory } => {
            let repo: Arc<dyn MailoxRepository> = if in_memory {
                Arc::new(InMemoryRepository::new())
            } else {
                let pg = PgRepository::connect(&cfg.database).await?;
                pg.migrate().await?;
                Arc::new(pg)
            };
            let summary = run_restore(&cfg, repo.as_ref(), &input).await?;
            println!(
                "Restore verified: {} domains, {} mailboxes, {} aliases, {} certs restored",
                summary.domains_restored,
                summary.mailboxes_restored,
                summary.aliases_restored,
                summary.certs_restored
            );
            Ok(())
        }
    }
}

/// Summary of entities restored by `run_restore`.
#[derive(Debug, Default, PartialEq, Eq)]
#[allow(clippy::struct_field_names)]
struct RestoreSummary {
    domains_restored: usize,
    mailboxes_restored: usize,
    aliases_restored: usize,
    certs_restored: usize,
}

async fn run_backup(
    cfg: &MailoxConfig,
    repo: &dyn MailoxRepository,
    output: &Path,
) -> Result<mailox::core::backup::BackupReport> {
    let snapshot = mailox::platform::build_snapshot(repo, &cfg.server.hostname).await?;
    let options = mailox::platform::backup_options_from_config(cfg);
    let report = create_backup_archive_with_options(output, &snapshot, &options)?;
    if let Some(parent) = output.parent() {
        let _ = prune_old_backups(parent, cfg.maintenance.backup_retention_count);
    }
    Ok(report)
}

async fn run_restore(
    cfg: &MailoxConfig,
    repo: &dyn MailoxRepository,
    input: &Path,
) -> Result<RestoreSummary> {
    let targets = mailox::platform::restore_targets_from_config(cfg, None);
    let (snapshot, files) = restore_backup_archive_with_targets(input, &targets)?;
    let applied = mailox::platform::apply_snapshot(repo, snapshot).await;
    Ok(RestoreSummary {
        domains_restored: applied.domains,
        mailboxes_restored: applied.mailboxes,
        aliases_restored: applied.aliases,
        certs_restored: files.certs,
    })
}

fn load_config(path: Option<&Path>) -> Result<MailoxConfig> {
    let mut cfg = if let Some(p) = path {
        MailoxConfig::load_from_path(p)?
    } else {
        let mut c = MailoxConfig::default();
        c.apply_env_overrides();
        c.validate()?;
        c
    };
    cfg.apply_env_overrides();
    Ok(cfg)
}

async fn run_server(cfg: MailoxConfig, in_memory: bool) -> Result<()> {
    let repo: Arc<dyn MailoxRepository> = if in_memory {
        warn!("starting Mailox with IN-MEMORY repository (data will not persist across restarts)");
        Arc::new(InMemoryRepository::new())
    } else {
        let pg = PgRepository::connect(&cfg.database)
            .await
            .context("could not connect to PostgreSQL (pass --in-memory for standalone dev)")?;
        pg.migrate().await?;
        Arc::new(pg)
    };

    seed_bootstrap_admin(&cfg, &repo).await;

    let guard_store: Arc<dyn GuardStore> = if in_memory {
        Arc::new(InMemoryGuardStore::new())
    } else {
        match RedisGuardStore::connect(&cfg.cache.url, &cfg.cache.key_prefix).await {
            Ok(store) => Arc::new(store),
            Err(e) => {
                warn!(error = %e, "Valkey/Redis unavailable, falling back to in-memory guard store");
                Arc::new(InMemoryGuardStore::new())
            }
        }
    };

    let guard = Arc::new(BruteForceGuard::new(cfg.guard.clone(), guard_store)?);
    let metrics = Arc::new(MetricsRegistry::new());
    let engines = EngineRegistry::from_config(&cfg.engines);
    let watchdog = Arc::new(HealthWatchdog::new(
        repo.clone(),
        guard.clone(),
        engines.clone(),
        metrics.clone(),
    ));

    let sni_resolver = Arc::new(DynamicSniResolver::new());
    match sni_resolver.load_configured(&cfg.tls, &cfg.server.hostname) {
        Ok(domains) => {
            if !domains.is_empty() {
                info!(?domains, "SNI certificates loaded");
            }
        }
        Err(err) => {
            // A configured-but-broken SNI cert must be loud, but the
            // panel (behind the edge proxy) should still come up so
            // the operator can fix it.
            warn!(%err, "SNI certificate load failed; HTTPS SNI serving degraded");
        }
    }

    let scheduler = Arc::new(JobScheduler::with_full_config(
        cfg.scheduler.clone(),
        cfg.maintenance.clone(),
        cfg.alerts.clone(),
        cfg.server.hostname.clone(),
        repo.clone(),
        engines.clone(),
        watchdog.clone(),
        metrics.clone(),
    ));
    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let sched_handle = scheduler.spawn(shutdown_rx);

    let autodiscover =
        AutodiscoverConfig::from_server(&cfg.server.hostname, &cfg.server.display_name);

    let bind_addr = cfg.server.bind_http.clone();
    let provisioner = if in_memory {
        mailox::core::provisioning::Provisioner::disabled()
    } else {
        mailox::core::provisioning::Provisioner::from_config(&cfg.engines)
    };
    let oidc_keys = Arc::new(if let Some(path) = &cfg.oauth2.signing_key_path {
        OidcKeyMaterial::load_or_create(path).context("loading OIDC signing key")?
    } else {
        warn!(
            "oauth2.signing_key_path not set: generating an ephemeral OIDC signing key; \
             ID tokens will not verify across restarts"
        );
        OidcKeyMaterial::generate()
    });
    let state = AppState {
        config: Arc::new(cfg),
        repo,
        guard,
        acme_challenges: Arc::new(AcmeChallengeStore::new()),
        sni_resolver: sni_resolver.clone(),
        oidc_keys,
        webauthn_challenges: Arc::new(RwLock::new(HashMap::new())),
        provisioner,
        engines,
        watchdog,
        metrics,
        autodiscover,
        pending_oidc: Arc::new(RwLock::new(HashMap::new())),
        sync_cancels: Arc::new(RwLock::new(HashMap::new())),
    };

    // Startup reconcile: regenerate mxwire routing/DKIM from DB state so
    // existing domains/mailboxes/DKIM keys are provisioned after upgrades,
    // and re-push Sieve scripts (vacation/forwarding) + app-password
    // hashes into dovecrate. Retried: dovecrate may still be running
    // its migrations when mailox starts.
    {
        let sync_state = state.clone();
        tokio::spawn(async move {
            // Backfill DMARC report mailboxes for domains created before
            // auto-provisioning existed, then sync routing once.
            if let Ok(domains) = sync_state.repo.list_domains().await {
                for domain in domains.iter().filter(|d| d.active) {
                    if let Some(warning) = mailox::api::routes::domains::ensure_dmarc_mailbox(
                        &sync_state,
                        &domain.domain,
                    )
                    .await
                    {
                        tracing::warn!(domain = %domain.domain, %warning, "dmarc mailbox backfill warning");
                    }
                }
            }
            if let Err(err) = sync_state.sync_mxwire().await {
                tracing::error!(%err, "startup mxwire sync failed");
            } else {
                tracing::info!("startup mxwire sync complete");
            }
            // Spam settings/policies -> mxshield (live), and real
            // mailbox usage from dovecrate. Re-pushed periodically
            // below so an mxshield restart or a missed push heals.
            sync_state.export_spam_routing_contract().await;
            let usage = sync_state.sync_mailbox_usage().await;
            tracing::info!(usage, "startup mailbox usage sync complete");
            for attempt in 1..=12 {
                let sieve = sync_state.sync_sieve_all().await;
                let app_pw = sync_state.sync_app_passwords_all().await;
                tracing::info!(attempt, sieve, app_pw, "startup dovecrate reconcile");
                // sync_*_all are best-effort counts; a shortfall can
                // just mean dovecrate was not up yet. Re-running is
                // idempotent, so retry a few times then stop.
                if attempt >= 3 {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_secs(10)).await;
            }
            // Periodic reconcile: spam settings -> mxshield and
            // used_bytes <- dovecrate, every 5 minutes.
            loop {
                tokio::time::sleep(std::time::Duration::from_secs(300)).await;
                sync_state.sync_spam_settings_to_mxshield().await;
                sync_state.sync_mailbox_usage().await;
            }
        });
    }
    // Optional direct HTTPS with SNI multi-cert selection
    // (tls.https_enabled). The compose deployment terminates TLS at
    // the edge proxy instead and leaves this off.
    let https_enabled = state.config.tls.https_enabled;
    let bind_https = state.config.server.bind_https.clone();
    let router = build_router(state);
    if https_enabled {
        let https_router = router.clone();
        tokio::spawn(async move {
            if let Err(err) = serve_https(https_router, sni_resolver, &bind_https).await {
                tracing::error!(%err, "HTTPS SNI listener failed");
            }
        });
    }
    let make_service = router.into_make_service_with_connect_info::<std::net::SocketAddr>();
    let listener = tokio::net::TcpListener::bind(&bind_addr)
        .await
        .with_context(|| format!("failed to bind HTTP listener on {bind_addr}"))?;
    info!(addr = %bind_addr, "Mailox server listening");

    axum::serve(listener, make_service)
        .with_graceful_shutdown(async move {
            let _ = tokio::signal::ctrl_c().await;
            info!("received shutdown signal");
            let _ = shutdown_tx.send(true);
        })
        .await?;

    let _ = sched_handle.await;
    Ok(())
}

/// Serve the panel over HTTPS with per-domain SNI certificate
/// selection (exact host, wildcard, then configured default).
async fn serve_https(
    router: axum::Router,
    sni_resolver: Arc<DynamicSniResolver>,
    bind_addr: &str,
) -> Result<()> {
    use axum::extract::ConnectInfo;
    use tower::ServiceBuilder;

    let server_config = sni_resolver
        .build_server_config()
        .context("building SNI TLS server config")?;
    let acceptor = tokio_rustls::TlsAcceptor::from(server_config);
    let listener = tokio::net::TcpListener::bind(bind_addr)
        .await
        .with_context(|| format!("failed to bind HTTPS listener on {bind_addr}"))?;
    info!(addr = %bind_addr, "Mailox HTTPS (SNI) server listening");
    loop {
        let (tcp, peer) = listener.accept().await?;
        let acceptor = acceptor.clone();
        let router = router.clone();
        tokio::spawn(async move {
            let tls = match acceptor.accept(tcp).await {
                Ok(tls) => tls,
                Err(err) => {
                    tracing::debug!(%peer, %err, "TLS handshake failed");
                    return;
                }
            };
            let service = ServiceBuilder::new()
                .map_request(move |mut req: http::Request<hyper::body::Incoming>| {
                    req.extensions_mut().insert(ConnectInfo(peer));
                    req.map(axum::body::Body::new)
                })
                .service(router);
            let hyper_service = hyper_util::service::TowerToHyperService::new(service);
            let io = hyper_util::rt::TokioIo::new(tls);
            if let Err(err) = hyper::server::conn::http1::Builder::new()
                .serve_connection(io, hyper_service)
                .await
            {
                tracing::debug!(%peer, %err, "HTTPS connection ended with error");
            }
        });
    }
}

async fn run_doctor(cfg: &MailoxConfig) -> Result<()> {
    println!("Mailox Doctor — Diagnostics");
    println!("  Hostname     : {}", cfg.server.hostname);
    println!("  HTTP Bind    : {}", cfg.server.bind_http);
    println!("  Live Engines : {}", cfg.engines.live_mode);
    println!("  Config Valid : OK");

    match PgRepository::connect(&cfg.database).await {
        Ok(pg) => match pg.ping().await {
            Ok(()) => println!("  PostgreSQL   : OK"),
            Err(e) => println!("  PostgreSQL   : ERROR ({e})"),
        },
        Err(e) => println!("  PostgreSQL   : UNREACHABLE ({e})"),
    }

    match RedisGuardStore::connect(&cfg.cache.url, &cfg.cache.key_prefix).await {
        Ok(store) => match store.ping().await {
            Ok(()) => println!("  Valkey/Redis : OK"),
            Err(e) => println!("  Valkey/Redis : ERROR ({e})"),
        },
        Err(e) => println!("  Valkey/Redis : UNREACHABLE ({e})"),
    }

    let cert_store = CertificateStore::new(&cfg.tls.cert_dir);
    let cert_info = cert_store.resolve_domain(&cfg.server.hostname);
    println!(
        "  TLS Cert     : {} ({})",
        if cert_info.exists { "FOUND" } else { "MISSING" },
        cert_info.cert_path.display()
    );

    Ok(())
}

/// First-boot: create the super-admin account from MAILOX_ADMIN_EMAIL /
/// MAILOX_ADMIN_PASSWORD when no admin exists yet, so panel login works
/// out of the box (Mailcow-style) instead of API-key-only access.
async fn seed_bootstrap_admin(cfg: &MailoxConfig, repo: &Arc<dyn MailoxRepository>) {
    let Some(password) = cfg.server.admin_password.clone() else {
        return;
    };
    match repo.list_admins().await {
        Ok(admins) if admins.is_empty() => {
            let username = cfg.server.admin_email.trim().to_ascii_lowercase();
            match hash_password(&password) {
                Ok(password_hash) => {
                    let admin = mailox::core::models::AdminUser {
                        username: username.clone(),
                        password_hash,
                        role: mailox::core::models::AdminRole::SuperAdmin,
                        allowed_domains: Vec::new(),
                        acl_permissions: Vec::new(),
                        active: true,
                        created_at: Utc::now(),
                    };
                    match repo.upsert_admin(admin).await {
                        Ok(_) => {
                            info!(admin = %username, "seeded bootstrap super-admin from environment");
                        }
                        Err(e) => warn!(error = %e, "failed to seed bootstrap admin"),
                    }
                }
                Err(e) => warn!(error = %e, "failed to hash bootstrap admin password"),
            }
        }
        Ok(_) => {}
        Err(e) => warn!(error = %e, "could not list admins for bootstrap seeding"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn cli_backup_and_restore_roundtrip_restores_domains_mailboxes_and_certs() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let src_certs = tmp.path().join("certs_src");
        let dst_certs = tmp.path().join("certs_dst");
        std::fs::create_dir_all(src_certs.join("example.com")).expect("mkdir");
        std::fs::write(src_certs.join("example.com/fullchain.pem"), b"PEM").expect("write");

        let mut src_cfg = MailoxConfig::default();
        src_cfg.tls.cert_dir = src_certs.display().to_string();

        let src_repo = InMemoryRepository::new();
        src_repo
            .create_domain(CreateDomain {
                domain: "example.com".into(),
                description: "Primary".into(),
                max_aliases: 100,
                max_mailboxes: 50,
                default_mailbox_quota_bytes: 1024,
                max_domain_quota_bytes: 10240,
                backup_mx: false,
                relay_all_recipients: false,
                active: true,
            })
            .await
            .expect("domain");
        src_repo
            .create_mailbox(
                CreateMailbox {
                    local_part: "alice".into(),
                    domain: "example.com".into(),
                    display_name: "Alice".into(),
                    password: "password123".into(),
                    quota_bytes: 1024,
                    active: true,
                },
                "$argon2id$hash".into(),
            )
            .await
            .expect("mailbox");

        let archive = tmp.path().join("backup.tar.gz");
        let report = run_backup(&src_cfg, &src_repo, &archive)
            .await
            .expect("backup");
        assert!(report.total_bytes > 0);

        let mut dst_cfg = MailoxConfig::default();
        dst_cfg.tls.cert_dir = dst_certs.display().to_string();
        let dst_repo = InMemoryRepository::new();

        let summary = run_restore(&dst_cfg, &dst_repo, &archive)
            .await
            .expect("restore");
        assert_eq!(summary.domains_restored, 1);
        assert_eq!(summary.mailboxes_restored, 1);
        assert_eq!(summary.certs_restored, 1);
        assert!(dst_repo
            .get_mailbox("alice@example.com")
            .await
            .expect("get")
            .is_some());
    }
}
