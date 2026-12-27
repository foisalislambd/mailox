use std::net::IpAddr;
use std::sync::Arc;

use mailox::core::config::GuardConfig;
use mailox::guard::{BruteForceGuard, GuardDecision, RedisGuardStore};

#[tokio::test]
#[ignore = "requires live Valkey 8 via VALKEY_URL"]
async fn live_valkey_bruteforce_guard_and_ratelimit() {
    let url = std::env::var("VALKEY_URL")
        .expect("VALKEY_URL must be set when running ignored Valkey integration tests");
    let store = Arc::new(
        RedisGuardStore::connect(&url, "mailox-ci-test")
            .await
            .unwrap(),
    );
    let cfg = GuardConfig {
        enabled: true,
        max_failures: 3,
        window_secs: 60,
        ban_duration_secs: 120,
        whitelist_cidrs: vec!["127.0.0.1/32".into()],
        ..GuardConfig::default()
    };
    let guard = BruteForceGuard::new(cfg, store).unwrap();
    guard.ping().await.unwrap();

    let attacker: IpAddr = "198.51.100.42".parse().unwrap();
    let _ = guard.unban_ip(attacker).await;

    assert!(matches!(
        guard
            .record_failure(attacker, "imap", "bad password")
            .await
            .unwrap(),
        GuardDecision::Allowed
    ));
    assert!(matches!(
        guard
            .record_failure(attacker, "imap", "bad password")
            .await
            .unwrap(),
        GuardDecision::Allowed
    ));
    assert!(matches!(
        guard
            .record_failure(attacker, "imap", "bad password")
            .await
            .unwrap(),
        GuardDecision::Banned { .. }
    ));
    assert!(matches!(
        guard.check_ip(attacker).await.unwrap(),
        GuardDecision::Banned { .. }
    ));

    let bans = guard.list_bans().await.unwrap();
    assert!(bans.iter().any(|b| b.ip == attacker));

    assert!(guard.unban_ip(attacker).await.unwrap());
    assert!(matches!(
        guard.check_ip(attacker).await.unwrap(),
        GuardDecision::Allowed
    ));

    // Sliding-window rate limiter against Valkey
    let rl_key = format!("ci-rl-{}", std::process::id());
    assert!(
        guard
            .check_rate_limit(&rl_key, 2, 60)
            .await
            .unwrap()
            .allowed
    );
    assert!(
        guard
            .check_rate_limit(&rl_key, 2, 60)
            .await
            .unwrap()
            .allowed
    );
    assert!(
        !guard
            .check_rate_limit(&rl_key, 2, 60)
            .await
            .unwrap()
            .allowed
    );
}
