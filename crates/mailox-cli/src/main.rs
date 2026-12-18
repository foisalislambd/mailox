use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use mailox_api::{build_router, AppState};
use mailox_autodiscover::AutodiscoverConfig;
use mailox_core::{
    dkim::generate_ed25519_dkim_key,
    engines::EngineRegistry,
    models::{CreateDomain, CreateMailbox},
    password::hash_password,
    MailoxConfig,
};
use mailox_db::{InMemoryRepository, MailoxRepository, PgRepository};
use mailox_guard::{BruteForceGuard, GuardStore, InMemoryGuardStore, RedisGuardStore};
use mailox_scheduler::{HealthWatchdog, JobScheduler, MetricsRegistry};
use mailox_tls::{AcmeChallengeStore, CertificateStore};
use tokio::sync::watch;
use tracing::{info, warn};
use tracing_subscriber::EnvFilter;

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
    /// Generate an Ed25519 DKIM keypair and print its DNS TXT record.
    Generate {
        domain: String,
        #[arg(short, long, default_value = "mailox")]
        selector: String,
        /// Persist the generated key to PostgreSQL.
        #[arg(long)]
        save: bool,
    },
}

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let cli = Cli::parse();
    let cfg = load_config(cli.config.as_deref())?;

    match cli.command {
        Commands::Serve { in_memory } => run_serve(cfg, in_memory).await,
        Commands::Domain { action } => match action {
            DomainAction::Add {
                domain,
                description,
            } => {
                let repo = connect_pg(&cfg).await?;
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
                let repo = connect_pg(&cfg).await?;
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
                println!(
                    "Created mailbox: {} (quota={} MiB)",
                    created.username, quota_mb
                );
                Ok(())
            }
        },
        Commands::Dkim { action } => match action {
            DkimAction::Generate {
                domain,
                selector,
                save,
            } => {
                let key = generate_ed25519_dkim_key(&domain, &selector)?;
                if save {
                    let repo = connect_pg(&cfg).await?;
                    repo.save_dkim_key(key.clone()).await?;
                    println!("Saved DKIM key to PostgreSQL.");
                }
                println!("DNS Host : {}._domainkey.{}", key.selector, key.domain);
                println!("DNS Type : TXT");
                println!("DNS Value: {}", key.dns_txt_record);
                Ok(())
            }
        },
        Commands::Doctor => run_doctor(&cfg).await,
        Commands::HashPassword { password } => {
            let hash = hash_password(&password)?;
            println!("{hash}");
            Ok(())
        }
    }
}

fn load_config(path: Option<&std::path::Path>) -> Result<MailoxConfig> {
    if let Some(p) = path {
        MailoxConfig::load_from_path(p).context("failed to load Mailox config")
    } else {
        let mut cfg = MailoxConfig::default();
        cfg.apply_env_overrides();
        cfg.validate()?;
        Ok(cfg)
    }
}

async fn connect_pg(cfg: &MailoxConfig) -> Result<PgRepository> {
    let repo = PgRepository::connect(&cfg.database).await?;
    repo.migrate().await?;
    Ok(repo)
}

async fn run_serve(cfg: MailoxConfig, in_memory: bool) -> Result<()> {
    let repo: Arc<dyn MailoxRepository> = if in_memory {
        warn!("running with in-memory repository (data will not persist)");
        Arc::new(InMemoryRepository::new())
    } else {
        let pg = connect_pg(&cfg).await?;
        info!("connected to PostgreSQL and applied migrations");
        Arc::new(pg)
    };

    let guard_store: Arc<dyn GuardStore> = if in_memory {
        Arc::new(InMemoryGuardStore::new())
    } else {
        match RedisGuardStore::connect(&cfg.cache.url, &cfg.cache.key_prefix).await {
            Ok(store) => {
                info!("connected to Valkey/Redis guard store");
                Arc::new(store)
            }
            Err(err) => {
                warn!("Valkey/Redis unavailable ({err}); falling back to in-memory guard store");
                Arc::new(InMemoryGuardStore::new())
            }
        }
    };

    let guard = Arc::new(BruteForceGuard::new(cfg.guard.clone(), guard_store)?);
    let metrics = Arc::new(MetricsRegistry::new());
    let engines = EngineRegistry::noop();
    let watchdog = Arc::new(HealthWatchdog::new(
        repo.clone(),
        guard.clone(),
        engines.clone(),
        metrics.clone(),
    ));
    let scheduler = Arc::new(JobScheduler::new(
        cfg.scheduler.clone(),
        repo.clone(),
        watchdog.clone(),
        metrics.clone(),
    ));

    let (shutdown_tx, shutdown_rx) = watch::channel(false);
    let sched_handle = scheduler.spawn(shutdown_rx);

    let autodiscover = AutodiscoverConfig {
        hostname: cfg.server.hostname.clone(),
        display_name: cfg.server.display_name.clone(),
        dav_url: format!("{}/dav", cfg.server.public_url.trim_end_matches('/')),
        ..AutodiscoverConfig::default()
    };

    let bind_addr = cfg.server.bind_http.clone();
    let state = AppState {
        config: Arc::new(cfg),
        repo,
        guard,
        acme_challenges: Arc::new(AcmeChallengeStore::new()),
        engines,
        watchdog,
        metrics,
        autodiscover,
    };

    let router = build_router(state);
    let listener = tokio::net::TcpListener::bind(&bind_addr)
        .await
        .with_context(|| format!("failed to bind HTTP listener on {bind_addr}"))?;
    info!(addr = %bind_addr, "Mailox server listening");

    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            let _ = tokio::signal::ctrl_c().await;
            info!("received shutdown signal");
            let _ = shutdown_tx.send(true);
        })
        .await?;

    let _ = sched_handle.await;
    Ok(())
}

async fn run_doctor(cfg: &MailoxConfig) -> Result<()> {
    println!("Mailox Doctor — Diagnostics");
    println!("  Hostname     : {}", cfg.server.hostname);
    println!("  HTTP Bind    : {}", cfg.server.bind_http);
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
