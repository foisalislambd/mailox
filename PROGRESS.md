# mailox — Porting & Capability Progress

**Headline Progress: `42.4%`** (`103.8` / `245` weighted capability points)

- **Verified Tests:** `23` passed, `0` failed (`cargo test --workspace`)
- **Features:** `40` active (`15` done, `2` via_crate, `4` partial, `19` todo) · `1` excluded (`na`)
- **Credit Rules:** `done` = 100%, `via_crate` = 100%, `partial` = 40%, `todo` = 0%, `na` = excluded
- **Last Updated:** 2026-12-18 19:57 UTC+6

## Subsystem Breakdown

| Subsystem | Features | Weight | Done | Via Crate | Partial | Todo | Progress |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `core` | 3 | 15 | 1 | 1 | 1 | 0 | **76.0%** |
| `storage` | 1 | 8 | 1 | 0 | 0 | 0 | **100.0%** |
| `admin-api` | 15 | 92 | 5 | 0 | 1 | 9 | **35.7%** |
| `guard` | 3 | 17 | 3 | 0 | 0 | 0 | **100.0%** |
| `tls` | 3 | 19 | 0 | 1 | 1 | 1 | **43.2%** |
| `autodiscover` | 4 | 17 | 3 | 0 | 0 | 1 | **82.4%** |
| `observability` | 4 | 20 | 2 | 0 | 1 | 1 | **62.0%** |
| `engines` | 4 | 33 | 0 | 0 | 0 | 4 | **0.0%** |
| `ui` | 2 | 18 | 0 | 0 | 0 | 2 | **0.0%** |
| `operations` | 1 | 6 | 0 | 0 | 0 | 1 | **0.0%** |

## Capability Matrix

| Feature | Subsystem | Wt | Status | RFC | Upstream Reference | Rust File | Tests |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| `config_toml_env` | `core` | 4 | `done` | - | `reference/mailcow/data/web/inc/vars.inc.php` | `crates/mailox-core/src/config.rs` | `default_config_is_valid,parse_partial_toml_uses_defaults,invalid_spam_thresholds_fail_validation` |
| `password_argon2id` | `core` | 5 | `via_crate` | RFC 9106 | `reference/mailcow/data/web/inc/functions.auth.inc.php` | `crates/mailox-core/src/password.rs` | `argon2id_hash_and_verify_roundtrip,short_password_is_rejected,token_hashing_is_deterministic` |
| `dkim_key_management` | `core` | 6 | `partial` | RFC 6376,RFC 8463 | `reference/mailcow/data/web/inc/functions.dkim.inc.php` | `crates/mailox-core/src/dkim.rs,crates/mailox-api/src/routes/dkim.rs` | `generates_valid_ed25519_dkim_key,full_admin_crud_lifecycle_works` |
| `postgres_schema_repo` | `storage` | 8 | `done` | - | `reference/mailcow/data/web/inc/init_db.inc.php` | `crates/mailox-db/src/postgres.rs,crates/mailox-db/src/memory.rs,crates/mailox-db/src/repository.rs` | `domain_and_mailbox_lifecycle` |
| `api_key_auth` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/json_api.php` | `crates/mailox-api/src/auth.rs` | `unauthenticated_admin_request_returns_401,full_admin_crud_lifecycle_works` |
| `domains_crud_api` | `admin-api` | 7 | `done` | - | `reference/mailcow/data/web/inc/functions.mailbox.inc.php` | `crates/mailox-api/src/routes/domains.rs` | `full_admin_crud_lifecycle_works` |
| `mailboxes_crud_api` | `admin-api` | 8 | `done` | - | `reference/mailcow/data/web/inc/functions.mailbox.inc.php` | `crates/mailox-api/src/routes/mailboxes.rs` | `full_admin_crud_lifecycle_works` |
| `aliases_crud_api` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.mailbox.inc.php` | `crates/mailox-api/src/routes/aliases.rs` | `full_admin_crud_lifecycle_works` |
| `quarantine_api` | `admin-api` | 7 | `partial` | - | `reference/mailcow/data/web/inc/functions.quarantine.inc.php,reference/mailcow/data/web/quarantine.php` | `crates/mailox-api/src/routes/quarantine.rs` | `full_admin_crud_lifecycle_works` |
| `bans_management_api` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.fail2ban.inc.php,reference/mailcow/data/web/f2b-banlist.php` | `crates/mailox-api/src/routes/bans.rs` | `full_admin_crud_lifecycle_works` |
| `domain_admin_rbac` | `admin-api` | 7 | `todo` | - | `reference/mailcow/data/web/inc/functions.domain_admin.inc.php,reference/mailcow/data/web/inc/functions.acl.inc.php` | - | - |
| `app_passwords` | `admin-api` | 5 | `todo` | - | `reference/mailcow/data/web/inc/functions.app_passwd.inc.php` | - | - |
| `two_factor_totp_webauthn` | `admin-api` | 7 | `todo` | RFC 6238 | `reference/mailcow/data/web/inc/functions.auth.inc.php` | - | - |
| `oauth2_oidc_provider` | `admin-api` | 8 | `todo` | RFC 6749 | `reference/mailcow/data/web/inc/functions.oauth2.inc.php` | - | - |
| `transports_relayhosts` | `admin-api` | 6 | `todo` | - | `reference/mailcow/data/web/inc/functions.transports.inc.php,reference/mailcow/data/web/inc/functions.fwdhost.inc.php` | - | - |
| `tls_policy_maps` | `admin-api` | 5 | `todo` | - | `reference/mailcow/data/web/inc/functions.tls_policy_maps.inc.php` | - | - |
| `address_rewriting_bcc` | `admin-api` | 5 | `todo` | - | `reference/mailcow/data/web/inc/functions.address_rewriting.inc.php` | - | - |
| `spam_policy_ratelimit_api` | `admin-api` | 6 | `todo` | - | `reference/mailcow/data/web/inc/functions.policy.inc.php,reference/mailcow/data/web/inc/functions.ratelimit.inc.php` | - | - |
| `mail_queue_control` | `admin-api` | 6 | `todo` | - | `reference/mailcow/data/web/inc/functions.mailq.inc.php` | - | - |
| `bruteforce_ip_banning` | `guard` | 7 | `done` | - | `reference/mailcow/data/Dockerfiles/netfilter` | `crates/mailox-guard/src/guard.rs,crates/mailox-guard/src/store.rs` | `brute_force_bans_after_threshold_and_respects_whitelist` |
| `cidr_allowlist_matching` | `guard` | 4 | `done` | RFC 4632,RFC 4291 | `reference/mailcow/data/Dockerfiles/netfilter` | `crates/mailox-guard/src/cidr.rs` | `cidr_matching_v4_and_v6` |
| `sliding_window_ratelimit` | `guard` | 6 | `done` | - | `reference/mailcow/data/web/inc/functions.ratelimit.inc.php` | `crates/mailox-guard/src/guard.rs` | `sliding_window_rate_limit_enforces_cap` |
| `rustls_cert_loading` | `tls` | 5 | `via_crate` | RFC 8446 | `reference/mailcow/data/Dockerfiles/nginx` | `crates/mailox-tls/src/cert.rs` | `resolve_domain_normalizes_case,empty_pem_is_rejected` |
| `acme_http01_auto_renewal` | `tls` | 8 | `partial` | RFC 8555 | `reference/mailcow/data/Dockerfiles/acme` | `crates/mailox-tls/src/acme.rs` | `acme_challenge_store_roundtrip,renewal_window_detection` |
| `sni_multi_domain_reload` | `tls` | 6 | `todo` | RFC 6066 | `reference/mailcow/data/Dockerfiles/acme,reference/mailcow/data/Dockerfiles/nginx` | - | - |
| `outlook_autodiscover_xml` | `autodiscover` | 5 | `done` | MS-OXDISCO | `reference/mailcow/data/web/autodiscover.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `outlook_xml_and_email_extraction` |
| `thunderbird_autoconfig_xml` | `autodiscover` | 4 | `done` | Mozilla Autoconfig | `reference/mailcow/data/web/autoconfig.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `thunderbird_autoconfig_contains_imap_and_smtp` |
| `apple_mobileconfig` | `autodiscover` | 5 | `done` | Apple Configuration Profile | `reference/mailcow/data/web/mobileconfig.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `apple_mobileconfig_escapes_special_chars` |
| `mta_sts_well_known` | `autodiscover` | 3 | `todo` | RFC 8461 | `reference/mailcow/data/web/mta-sts.php` | - | - |
| `watchdog_health_probes` | `observability` | 6 | `done` | - | `reference/mailcow/data/Dockerfiles/watchdog` | `crates/mailox-scheduler/src/watchdog.rs,crates/mailox-api/src/routes/health.rs` | `watchdog_probes_all_six_components` |
| `prometheus_metrics` | `observability` | 4 | `done` | OpenMetrics | `reference/mailcow/data/Dockerfiles/watchdog` | `crates/mailox-scheduler/src/metrics.rs` | `renders_valid_prometheus_text` |
| `scheduled_maintenance_jobs` | `observability` | 6 | `partial` | - | `reference/mailcow/data/Dockerfiles/watchdog,reference/mailcow/data/web/inc/functions.quota_notification.inc.php` | `crates/mailox-scheduler/src/scheduler.rs` | `maintenance_pass_purges_expired_sessions_and_records_status` |
| `alert_notifications` | `observability` | 4 | `todo` | - | `reference/mailcow/data/web/inc/functions.pushover.inc.php` | - | - |
| `engine_wiring_mxwire` | `engines` | 9 | `todo` | RFC 5321 | `reference/mailcow/data/Dockerfiles/postfix` | - | - |
| `engine_wiring_dovecrate` | `engines` | 9 | `todo` | RFC 9051,RFC 8621 | `reference/mailcow/data/Dockerfiles/dovecot` | - | - |
| `engine_wiring_mxshield` | `engines` | 8 | `todo` | - | `reference/mailcow/data/Dockerfiles/rspamd` | - | - |
| `engine_wiring_davbay` | `engines` | 7 | `todo` | RFC 4791,RFC 6352 | `reference/mailcow/data/Dockerfiles/sogo` | - | - |
| `admin_web_ui` | `ui` | 8 | `todo` | - | `reference/mailcow/data/web/admin` | - | - |
| `webmail_client_ui` | `ui` | 10 | `todo` | RFC 8621 | `reference/mailcow/data/web/sogo-auth.php` | - | - |
| `backup_restore_cli` | `operations` | 6 | `todo` | - | `reference/mailcow/data/Dockerfiles/backup` | - | - |
| `docker_socket_api` | `operations` | 5 | `na` | - | `reference/mailcow/data/Dockerfiles/dockerapi,reference/mailcow/data/web/inc/functions.docker.inc.php` | - | - |
