# mailox — Porting & Capability Progress

**Headline Progress: `100.0%`** (`245.0` / `245` weighted capability points)

- **Verified Tests:** `56` passed, `0` failed (`cargo test --workspace`)
- **Features:** `40` active (`38` done, `2` via_crate, `0` partial, `0` todo) · `1` excluded (`na`)
- **Credit Rules:** `done` = 100%, `via_crate` = 100%, `partial` = 40%, `todo` = 0%, `na` = excluded
- **Last Updated:** 2026-12-18 22:48 UTC+6

## Subsystem Breakdown

| Subsystem | Features | Weight | Done | Via Crate | Partial | Todo | Progress |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `core` | 3 | 15 | 2 | 1 | 0 | 0 | **100.0%** |
| `storage` | 1 | 8 | 1 | 0 | 0 | 0 | **100.0%** |
| `admin-api` | 15 | 92 | 15 | 0 | 0 | 0 | **100.0%** |
| `guard` | 3 | 17 | 3 | 0 | 0 | 0 | **100.0%** |
| `tls` | 3 | 19 | 2 | 1 | 0 | 0 | **100.0%** |
| `autodiscover` | 4 | 17 | 4 | 0 | 0 | 0 | **100.0%** |
| `observability` | 4 | 20 | 4 | 0 | 0 | 0 | **100.0%** |
| `engines` | 4 | 33 | 4 | 0 | 0 | 0 | **100.0%** |
| `ui` | 2 | 18 | 2 | 0 | 0 | 0 | **100.0%** |
| `operations` | 1 | 6 | 1 | 0 | 0 | 0 | **100.0%** |

## Capability Matrix

| Feature | Subsystem | Wt | Status | RFC | Upstream Reference | Rust File | Tests |
| --- | --- | ---: | --- | --- | --- | --- | --- |
| `config_toml_env` | `core` | 4 | `done` | - | `reference/mailcow/data/web/inc/vars.inc.php` | `crates/mailox-core/src/config.rs` | `default_config_is_valid,parse_partial_toml_uses_defaults,invalid_spam_thresholds_fail_validation` |
| `password_argon2id` | `core` | 5 | `via_crate` | RFC 9106 | `reference/mailcow/data/web/inc/functions.auth.inc.php` | `crates/mailox-core/src/password.rs` | `argon2id_hash_and_verify_roundtrip,short_password_is_rejected,token_hashing_is_deterministic` |
| `dkim_key_management` | `core` | 6 | `done` | RFC 6376,RFC 8463 | `reference/mailcow/data/web/inc/functions.dkim.inc.php` | `crates/mailox-core/src/dkim.rs,crates/mailox-api/src/routes/dkim.rs` | `generates_valid_ed25519_dkim_key,generates_valid_rsa2048_dkim_key,dkim_rsa_generation_and_key_rotation_api_works` |
| `postgres_schema_repo` | `storage` | 8 | `done` | - | `reference/mailcow/data/web/inc/init_db.inc.php` | `crates/mailox-db/src/postgres.rs,crates/mailox-db/src/memory.rs,crates/mailox-db/src/repository.rs` | `domain_and_mailbox_lifecycle` |
| `api_key_auth` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/json_api.php` | `crates/mailox-api/src/auth.rs` | `unauthenticated_admin_request_returns_401,full_admin_crud_lifecycle_works` |
| `domains_crud_api` | `admin-api` | 7 | `done` | - | `reference/mailcow/data/web/inc/functions.mailbox.inc.php` | `crates/mailox-api/src/routes/domains.rs` | `full_admin_crud_lifecycle_works` |
| `mailboxes_crud_api` | `admin-api` | 8 | `done` | - | `reference/mailcow/data/web/inc/functions.mailbox.inc.php` | `crates/mailox-api/src/routes/mailboxes.rs` | `full_admin_crud_lifecycle_works` |
| `aliases_crud_api` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.mailbox.inc.php` | `crates/mailox-api/src/routes/aliases.rs` | `full_admin_crud_lifecycle_works` |
| `quarantine_api` | `admin-api` | 7 | `done` | - | `reference/mailcow/data/web/inc/functions.quarantine.inc.php,reference/mailcow/data/web/quarantine.php` | `crates/mailox-api/src/routes/quarantine.rs` | `full_admin_crud_lifecycle_works,quarantine_release_reinjects_and_digest_sends_email` |
| `bans_management_api` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.fail2ban.inc.php,reference/mailcow/data/web/f2b-banlist.php` | `crates/mailox-api/src/routes/bans.rs` | `full_admin_crud_lifecycle_works` |
| `domain_admin_rbac` | `admin-api` | 7 | `done` | - | `reference/mailcow/data/web/inc/functions.domain_admin.inc.php,reference/mailcow/data/web/inc/functions.acl.inc.php` | `crates/mailox-api/src/routes/rbac.rs,crates/mailox-api/src/auth.rs` | `domain_admin_rbac_scopes_access_and_logs_audit` |
| `app_passwords` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.app_passwd.inc.php` | `crates/mailox-api/src/routes/app_passwords.rs` | `app_passwords_crud_and_protocol_verification_work` |
| `two_factor_totp_webauthn` | `admin-api` | 7 | `done` | RFC 6238 | `reference/mailcow/data/web/inc/functions.auth.inc.php` | `crates/mailox-core/src/totp.rs,crates/mailox-api/src/routes/two_factor.rs` | `rfc6238_totp_roundtrip_and_drift_window,webauthn_ed25519_assertion_verifies_and_blocks_replay,two_factor_totp_and_webauthn_lifecycle_works` |
| `oauth2_oidc_provider` | `admin-api` | 8 | `done` | RFC 6749 | `reference/mailcow/data/web/inc/functions.oauth2.inc.php` | `crates/mailox-core/src/oauth2.rs,crates/mailox-api/src/routes/oauth2.rs` | `pkce_s256_and_oidc_jwt_sign_work,oauth2_pkce_oidc_discovery_jwks_and_userinfo_work` |
| `transports_relayhosts` | `admin-api` | 6 | `done` | - | `reference/mailcow/data/web/inc/functions.transports.inc.php,reference/mailcow/data/web/inc/functions.fwdhost.inc.php` | `crates/mailox-api/src/routes/routing.rs` | `transports_relayhosts_fwdhosts_tls_policies_and_rewriting_work` |
| `tls_policy_maps` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.tls_policy_maps.inc.php` | `crates/mailox-api/src/routes/routing.rs` | `transports_relayhosts_fwdhosts_tls_policies_and_rewriting_work` |
| `address_rewriting_bcc` | `admin-api` | 5 | `done` | - | `reference/mailcow/data/web/inc/functions.address_rewriting.inc.php` | `crates/mailox-core/src/rewriting.rs,crates/mailox-api/src/routes/routing.rs` | `rewriting_applies_recipient_maps_and_bcc_rules,transports_relayhosts_fwdhosts_tls_policies_and_rewriting_work` |
| `spam_policy_ratelimit_api` | `admin-api` | 6 | `done` | - | `reference/mailcow/data/web/inc/functions.policy.inc.php,reference/mailcow/data/web/inc/functions.ratelimit.inc.php` | `crates/mailox-api/src/routes/routing.rs` | `spam_policies_and_ratelimits_api_works` |
| `mail_queue_control` | `admin-api` | 6 | `done` | - | `reference/mailcow/data/web/inc/functions.mailq.inc.php` | `crates/mailox-api/src/routes/mailq.rs,crates/mailox-core/src/clients/mxwire.rs` | `mail_queue_control_inspect_flush_and_delete_work,mxwire_client_live_smtp_health_enqueue_and_queue_control` |
| `bruteforce_ip_banning` | `guard` | 7 | `done` | - | `reference/mailcow/data/Dockerfiles/netfilter` | `crates/mailox-guard/src/guard.rs,crates/mailox-guard/src/store.rs` | `brute_force_bans_after_threshold_and_respects_whitelist` |
| `cidr_allowlist_matching` | `guard` | 4 | `done` | RFC 4632,RFC 4291 | `reference/mailcow/data/Dockerfiles/netfilter` | `crates/mailox-guard/src/cidr.rs` | `cidr_matching_v4_and_v6` |
| `sliding_window_ratelimit` | `guard` | 6 | `done` | - | `reference/mailcow/data/web/inc/functions.ratelimit.inc.php` | `crates/mailox-guard/src/guard.rs` | `sliding_window_rate_limit_enforces_cap` |
| `rustls_cert_loading` | `tls` | 5 | `via_crate` | RFC 8446 | `reference/mailcow/data/Dockerfiles/nginx` | `crates/mailox-tls/src/cert.rs` | `resolve_domain_normalizes_case,empty_pem_is_rejected` |
| `acme_http01_auto_renewal` | `tls` | 8 | `done` | RFC 8555 | `reference/mailcow/data/Dockerfiles/acme` | `crates/mailox-tls/src/acme.rs` | `acme_challenge_store_roundtrip,renewal_window_detection,acme_v2_http01_full_issuance_flow_succeeds` |
| `sni_multi_domain_reload` | `tls` | 6 | `done` | RFC 6066 | `reference/mailcow/data/Dockerfiles/acme,reference/mailcow/data/Dockerfiles/nginx` | `crates/mailox-tls/src/sni.rs,crates/mailox-api/src/routes/mailq.rs` | `sni_resolver_matches_exact_wildcard_and_hot_reloads` |
| `outlook_autodiscover_xml` | `autodiscover` | 5 | `done` | MS-OXDISCO | `reference/mailcow/data/web/autodiscover.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `outlook_xml_and_email_extraction` |
| `thunderbird_autoconfig_xml` | `autodiscover` | 4 | `done` | Mozilla Autoconfig | `reference/mailcow/data/web/autoconfig.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `thunderbird_autoconfig_contains_imap_and_smtp` |
| `apple_mobileconfig` | `autodiscover` | 5 | `done` | Apple Configuration Profile | `reference/mailcow/data/web/mobileconfig.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `apple_mobileconfig_escapes_special_chars` |
| `mta_sts_well_known` | `autodiscover` | 3 | `done` | RFC 8461 | `reference/mailcow/data/web/mta-sts.php` | `crates/mailox-autodiscover/src/lib.rs,crates/mailox-api/src/routes/autodiscover.rs` | `mta_sts_policy_renders_rfc8461_format,mta_sts_well_known_serves_rfc8461_policy` |
| `watchdog_health_probes` | `observability` | 6 | `done` | - | `reference/mailcow/data/Dockerfiles/watchdog` | `crates/mailox-scheduler/src/watchdog.rs,crates/mailox-api/src/routes/health.rs` | `watchdog_probes_all_six_components` |
| `prometheus_metrics` | `observability` | 4 | `done` | OpenMetrics | `reference/mailcow/data/Dockerfiles/watchdog` | `crates/mailox-scheduler/src/metrics.rs` | `renders_valid_prometheus_text` |
| `scheduled_maintenance_jobs` | `observability` | 6 | `done` | - | `reference/mailcow/data/Dockerfiles/watchdog,reference/mailcow/data/web/inc/functions.quota_notification.inc.php` | `crates/mailox-scheduler/src/scheduler.rs` | `maintenance_pass_purges_expired_sessions_and_records_status,maintenance_pass_handles_quota_warnings_quarantine_expiry_digest_and_backup` |
| `alert_notifications` | `observability` | 4 | `done` | - | `reference/mailcow/data/web/inc/functions.pushover.inc.php` | `crates/mailox-scheduler/src/alerts.rs` | `alert_dispatcher_sends_webhook_pushover_email_and_enforces_cooldown` |
| `engine_wiring_mxwire` | `engines` | 9 | `done` | RFC 5321 | `reference/mailcow/data/Dockerfiles/postfix` | `crates/mailox-core/src/clients/mxwire.rs,crates/mailox-core/src/engines.rs` | `mxwire_client_live_smtp_health_enqueue_and_queue_control` |
| `engine_wiring_dovecrate` | `engines` | 9 | `done` | RFC 9051,RFC 8621 | `reference/mailcow/data/Dockerfiles/dovecot` | `crates/mailox-core/src/clients/dovecrate.rs,crates/mailox-core/src/engines.rs` | `dovecrate_client_live_lmtp_and_jmap_work` |
| `engine_wiring_mxshield` | `engines` | 8 | `done` | - | `reference/mailcow/data/Dockerfiles/rspamd` | `crates/mailox-core/src/clients/mxshield.rs,crates/mailox-core/src/engines.rs` | `mxshield_client_live_checkv2_and_bayes_learning_work` |
| `engine_wiring_davbay` | `engines` | 7 | `done` | RFC 4791,RFC 6352 | `reference/mailcow/data/Dockerfiles/sogo` | `crates/mailox-core/src/clients/davbay.rs,crates/mailox-core/src/engines.rs` | `davbay_client_live_health_and_principal_lifecycle_work` |
| `admin_web_ui` | `ui` | 8 | `done` | - | `reference/mailcow/data/web/admin` | `crates/mailox-api/src/routes/ui.rs` | `admin_console_and_webmail_jmap_dav_ui_work` |
| `webmail_client_ui` | `ui` | 10 | `done` | RFC 8621 | `reference/mailcow/data/web/sogo-auth.php` | `crates/mailox-api/src/routes/ui.rs` | `admin_console_and_webmail_jmap_dav_ui_work` |
| `backup_restore_cli` | `operations` | 6 | `done` | - | `reference/mailcow/data/Dockerfiles/backup` | `crates/mailox-core/src/backup.rs,crates/mailox-cli/src/main.rs` | `backup_and_restore_roundtrip_verifies_checksums,cli_backup_and_restore_roundtrip_restores_domains_mailboxes_and_certs` |
| `docker_socket_api` | `operations` | 5 | `na` | - | `reference/mailcow/data/Dockerfiles/dockerapi,reference/mailcow/data/web/inc/functions.docker.inc.php` | - | - |
