use chrono::{Duration, Utc};
use mailox::core::{
    config::DatabaseConfig,
    models::{AuditLogEntry, CreateAlias, CreateDomain, CreateMailbox, QuarantineItem, Session},
};
use mailox::db::{MailoxRepository, PgRepository};
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires live PostgreSQL 17 via DATABASE_URL"]
async fn live_postgres_migrations_and_repository_crud() {
    let url = std::env::var("DATABASE_URL")
        .expect("DATABASE_URL must be set when running ignored PostgreSQL integration tests");
    let cfg = DatabaseConfig {
        url,
        max_connections: 5,
        min_connections: 1,
        connect_timeout_secs: 10,
    };

    let repo = PgRepository::connect(&cfg).await.unwrap();
    repo.migrate().await.unwrap();
    repo.ping().await.unwrap();

    let suffix = Uuid::new_v4().simple().to_string();
    let domain_name = format!("pgtest-{}.example", &suffix[..8]);

    let domain = repo
        .create_domain(CreateDomain {
            domain: domain_name.clone(),
            description: "Live PG 17 test".into(),
            max_aliases: 50,
            max_mailboxes: 25,
            default_mailbox_quota_bytes: 1024 * 1024 * 1024,
            max_domain_quota_bytes: 10 * 1024 * 1024 * 1024,
            backup_mx: false,
            relay_all_recipients: false,
            active: true,
        })
        .await
        .unwrap();
    assert_eq!(domain.domain, domain_name);

    let mb = repo
        .create_mailbox(
            CreateMailbox {
                local_part: "alice".into(),
                domain: domain_name.clone(),
                display_name: "Alice PG".into(),
                password: "UnusedRawPassword123!".into(),
                quota_bytes: 1024 * 1024 * 100,
                active: true,
            },
            "argon2id-hash-placeholder".into(),
        )
        .await
        .unwrap();
    assert_eq!(mb.username, format!("alice@{domain_name}"));

    let alias = repo
        .create_alias(CreateAlias {
            address: format!("info@{domain_name}"),
            goto: vec![mb.username.clone()],
            domain: domain_name.clone(),
            active: true,
            expires_at: None,
        })
        .await
        .unwrap();
    assert_eq!(alias.goto, vec![mb.username.clone()]);

    let sess = Session {
        id: Uuid::new_v4(),
        username: mb.username.clone(),
        is_admin: false,
        impersonated_by: None,
        token_hash: format!("pg-tok-{suffix}"),
        created_at: Utc::now(),
        expires_at: Utc::now() + Duration::hours(1),
    };
    repo.save_session(sess.clone()).await.unwrap();
    assert!(repo
        .find_session_by_hash(&sess.token_hash)
        .await
        .unwrap()
        .is_some());

    let q_id = Uuid::new_v4();
    repo.add_quarantine_item(QuarantineItem {
        id: q_id,
        queue_id: "PG-Q1".into(),
        sender: "spam@outside.test".into(),
        recipient: mb.username.clone(),
        subject: "PG Test".into(),
        spam_score: 9.2,
        symbols: vec!["SPAM".into()],
        action: "quarantine".into(),
        raw_size_bytes: 28,
        released: false,
        raw_message: Some("Subject: PG Test\r\n\r\nbody".into()),
        created_at: Utc::now(),
    })
    .await
    .unwrap();
    assert!(repo.mark_quarantine_released(q_id).await.unwrap().is_some());

    repo.append_audit_log(AuditLogEntry {
        id: Uuid::new_v4(),
        actor: "ci-test".into(),
        action: "pg_live_test".into(),
        target: domain_name.clone(),
        details: "verified 0001+0002 migrations".into(),
        created_at: Utc::now(),
    })
    .await
    .unwrap();

    // Clean up
    assert!(repo.delete_quarantine_item(q_id).await.unwrap());
    assert!(repo.delete_alias(alias.id).await.unwrap());
    assert!(repo.delete_mailbox(&mb.username).await.unwrap());
    assert!(repo.delete_domain(&domain_name).await.unwrap());
}
