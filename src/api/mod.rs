//! Axum HTTP router for Mailox: Admin REST API (`/api/v1/...`), OAuth2/OIDC SSO,
//! Prometheus `/metrics`, ACME HTTP-01 challenge endpoint, RFC 8461 MTA-STS policy,
//! Outlook/Thunderbird/Apple autodiscovery, Interactive Admin Console, and JMAP/DAV Webmail UI.

pub mod auth;
pub mod error;
pub mod middleware;
pub mod routes;
pub mod state;

use axum::{
    extract::DefaultBodyLimit,
    middleware as axum_mw,
    routing::{any, delete, get, patch, post, put},
    Router,
};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

pub use state::AppState;

/// Construct the full Mailox HTTP router.
pub fn build_router(state: AppState) -> Router {
    let api_v1 = Router::new()
        .route("/health", get(routes::health::api_health))
        .route("/csrf-token", get(middleware::csrf_token_handler))
        .route("/auth/login", post(routes::auth_login::login))
        .route("/auth/logout", post(routes::auth_login::logout))
        .route("/auth/me", get(routes::auth_login::me))
        .route("/auth/external", get(routes::identity::external_auth_info))
        .route("/auth/ldap/login", post(routes::identity::ldap_login))
        .route("/auth/oidc/start", get(routes::identity::oidc_start))
        .route("/auth/oidc/callback", get(routes::identity::oidc_callback))
        .route(
            "/auth/change-password",
            post(routes::auth_login::change_password),
        )
        .route("/auth/impersonate", post(routes::auth_login::impersonate))
        .route(
            "/auth/impersonate/stop",
            post(routes::auth_login::impersonate_stop),
        )
        .route(
            "/admin/test-mail",
            post(routes::admin_test_mail::send_test_mail),
        )
        .route(
            "/domains",
            get(routes::domains::list_domains).post(routes::domains::create_domain),
        )
        .route(
            "/domains/{domain}",
            get(routes::domains::get_domain)
                .patch(routes::domains::update_domain)
                .delete(routes::domains::delete_domain),
        )
        .route(
            "/mailboxes",
            get(routes::mailboxes::list_mailboxes).post(routes::mailboxes::create_mailbox),
        )
        .route(
            "/mailboxes/{email}",
            get(routes::mailboxes::get_mailbox)
                .patch(routes::mailboxes::update_mailbox)
                .delete(routes::mailboxes::delete_mailbox),
        )
        .route(
            "/aliases",
            get(routes::aliases::list_aliases).post(routes::aliases::create_alias),
        )
        .route(
            "/aliases/{id}",
            patch(routes::aliases::update_alias).delete(routes::aliases::delete_alias),
        )
        .route(
            "/aliases/temp",
            post(routes::user_features::create_temp_alias),
        )
        .route(
            "/domain-aliases",
            get(routes::user_features::list_domain_aliases)
                .post(routes::user_features::create_domain_alias),
        )
        .route(
            "/domain-aliases/{alias_domain}",
            patch(routes::user_features::update_domain_alias)
                .delete(routes::user_features::delete_domain_alias),
        )
        .route(
            "/mailboxes/{email}/sieve-filters",
            get(routes::user_features::list_sieve_filters)
                .post(routes::user_features::create_sieve_filter),
        )
        .route(
            "/mailboxes/{email}/sieve-filters/{id}",
            patch(routes::user_features::update_sieve_filter)
                .delete(routes::user_features::delete_sieve_filter),
        )
        .route(
            "/mailboxes/{email}/sieve-script",
            post(routes::user_features::get_sieve_script),
        )
        .route(
            "/mailboxes/{email}/vacation",
            get(routes::user_features::get_vacation)
                .put(routes::user_features::upsert_vacation)
                .delete(routes::user_features::delete_vacation),
        )
        .route(
            "/mailboxes/{email}/forwarding",
            get(routes::user_features::get_forwarding)
                .put(routes::user_features::upsert_forwarding)
                .delete(routes::user_features::delete_forwarding),
        )
        .route("/dkim/{domain}", get(routes::dkim::list_dkim_keys))
        .route(
            "/dkim/{domain}/generate",
            post(routes::dkim::generate_dkim_key),
        )
        .route("/dkim/{domain}/rotate", post(routes::dkim::rotate_dkim_key))
        .route(
            "/domains/{domain}/dns",
            get(routes::dns::domain_dns_records),
        )
        .route("/dns/{domain}", get(routes::dns::domain_dns_records))
        .route("/quarantine", get(routes::quarantine::list_quarantine))
        .route(
            "/quarantine/digest",
            post(routes::quarantine::send_quarantine_digest),
        )
        .route(
            "/quarantine/{id}/release",
            post(routes::quarantine::release_quarantine),
        )
        .route(
            "/quarantine/{id}",
            delete(routes::quarantine::delete_quarantine),
        )
        .route(
            "/bans",
            get(routes::bans::list_bans).post(routes::bans::create_ban),
        )
        .route("/bans/{ip}", delete(routes::bans::delete_ban))
        .route("/bans/firewall", get(routes::bans::firewall_desired_state))
        .route("/logs", get(routes::logs::list_log_sources))
        .route("/logs/{source}", get(routes::logs::tail_log))
        .route("/logs/{source}/stream", get(routes::logs::stream_log))
        .route(
            "/spam-settings/{scope}",
            get(routes::spam_settings::get_spam_settings)
                .put(routes::spam_settings::upsert_spam_settings)
                .delete(routes::spam_settings::delete_spam_settings),
        )
        .route(
            "/engine-contract/spam-routing",
            get(routes::spam_settings::engine_contract),
        )
        .route(
            "/mailbox-templates",
            get(routes::templates::list_templates).post(routes::templates::create_template),
        )
        .route(
            "/mailbox-templates/{id}",
            put(routes::templates::update_template).delete(routes::templates::delete_template),
        )
        .route(
            "/mailbox-templates/{id}/apply",
            post(routes::templates::apply_template),
        )
        .route(
            "/sync-jobs",
            get(routes::sync_jobs::list_sync_jobs).post(routes::sync_jobs::create_sync_job),
        )
        .route(
            "/sync-jobs/{id}",
            delete(routes::sync_jobs::delete_sync_job),
        )
        .route("/sync-jobs/{id}/run", post(routes::sync_jobs::run_sync_job))
        .route(
            "/sync-jobs/{id}/cancel",
            post(routes::sync_jobs::cancel_sync_job),
        )
        .route("/tls/sni", get(routes::mailq::sni_status))
        .route(
            "/domain-admins",
            get(routes::rbac::list_domain_admins).post(routes::rbac::upsert_domain_admin),
        )
        .route(
            "/domain-admins/{username}",
            delete(routes::rbac::delete_domain_admin),
        )
        .route(
            "/api-keys",
            get(routes::platform::list_api_keys).post(routes::rbac::create_api_key),
        )
        .route("/api-keys/{id}", delete(routes::platform::delete_api_key))
        .route(
            "/api-keys/{id}/active",
            post(routes::platform::set_api_key_active),
        )
        .route(
            "/settings",
            get(routes::platform::get_settings).put(routes::platform::update_settings),
        )
        .route("/version", get(routes::platform::get_version))
        .route("/version/check", post(routes::platform::post_update_check))
        .route(
            "/backups",
            get(routes::platform::list_backups).post(routes::platform::create_backup),
        )
        .route("/backups/restore", post(routes::platform::restore_backup))
        .route("/backups/{name}", get(routes::platform::download_backup))
        .route("/guard/check", post(routes::platform::guard_check))
        .route(
            "/guard/report-failure",
            post(routes::platform::guard_report_failure),
        )
        .route("/guard/ratelimit", post(routes::platform::guard_ratelimit))
        .route("/audit-logs", get(routes::rbac::list_audit_logs))
        .route(
            "/app-passwords",
            get(routes::app_passwords::list_app_passwords)
                .post(routes::app_passwords::create_app_password),
        )
        .route(
            "/app-passwords/verify",
            post(routes::app_passwords::verify_app_password),
        )
        .route(
            "/app-passwords/{id}",
            delete(routes::app_passwords::delete_app_password),
        )
        .route(
            "/auth/2fa/totp/enroll",
            post(routes::two_factor::totp_enroll),
        )
        .route(
            "/auth/2fa/totp/verify",
            post(routes::two_factor::totp_verify),
        )
        .route("/auth/2fa/totp", delete(routes::two_factor::totp_delete))
        .route(
            "/auth/2fa/webauthn/register/start",
            post(routes::two_factor::webauthn_register_start),
        )
        .route(
            "/auth/2fa/webauthn/register/finish",
            post(routes::two_factor::webauthn_register_finish),
        )
        .route(
            "/auth/2fa/webauthn/auth/start",
            post(routes::two_factor::webauthn_auth_start),
        )
        .route(
            "/auth/2fa/webauthn/auth/finish",
            post(routes::two_factor::webauthn_auth_finish),
        )
        .route(
            "/oauth2/clients",
            get(routes::oauth2::list_clients).post(routes::oauth2::create_client),
        )
        .route(
            "/oauth2/clients/{client_id}",
            delete(routes::oauth2::delete_client),
        )
        .route(
            "/transports",
            get(routes::routing::list_transports).post(routes::routing::create_transport),
        )
        .route(
            "/transports/{id}",
            delete(routes::routing::delete_transport),
        )
        .route(
            "/relayhosts",
            get(routes::routing::list_relayhosts).post(routes::routing::create_relayhost),
        )
        .route(
            "/relayhosts/{id}",
            delete(routes::routing::delete_relayhost),
        )
        .route(
            "/fwdhosts",
            get(routes::routing::list_fwdhosts).post(routes::routing::create_fwdhost),
        )
        .route("/fwdhosts/{id}", delete(routes::routing::delete_fwdhost))
        .route(
            "/tls-policies",
            get(routes::routing::list_tls_policies).post(routes::routing::create_tls_policy),
        )
        .route(
            "/tls-policies/{id}",
            delete(routes::routing::delete_tls_policy),
        )
        .route(
            "/bcc-maps",
            get(routes::routing::list_bcc_maps).post(routes::routing::create_bcc_map),
        )
        .route("/bcc-maps/{id}", delete(routes::routing::delete_bcc_map))
        .route(
            "/recipient-maps",
            get(routes::routing::list_recipient_maps).post(routes::routing::create_recipient_map),
        )
        .route(
            "/recipient-maps/{id}",
            delete(routes::routing::delete_recipient_map),
        )
        .route(
            "/rewriting/evaluate",
            post(routes::routing::evaluate_rewriting),
        )
        .route(
            "/policies",
            get(routes::routing::list_spam_policies).post(routes::routing::create_spam_policy),
        )
        .route(
            "/policies/{id}",
            delete(routes::routing::delete_spam_policy),
        )
        .route(
            "/ratelimits",
            get(routes::routing::list_ratelimits).post(routes::routing::upsert_ratelimit),
        )
        .route(
            "/ratelimits/{object}",
            delete(routes::routing::delete_ratelimit),
        )
        .route(
            "/mta-sts",
            get(routes::routing::list_mta_sts).post(routes::routing::upsert_mta_sts),
        )
        .route("/mailq", get(routes::mailq::list_queue))
        .route("/mailq/flush", post(routes::mailq::flush_queue))
        .route("/mailq/{id}", delete(routes::mailq::delete_queue_item))
        .route("/mailq/{id}/retry", post(routes::mailq::retry_queue_item))
        .route("/mailq/{id}/hold", post(routes::mailq::hold_queue_item))
        .route(
            "/mailq/{id}/release",
            post(routes::mailq::release_queue_item),
        )
        .route("/tls/reload", post(routes::mailq::reload_tls_certs))
        .route("/webmail/jmap", post(routes::ui::webmail_jmap_proxy))
        .route("/webmail/dav/summary", get(routes::ui::webmail_dav_summary))
        // Attachment upload is the one route allowed a large body: the
        // route-level DefaultBodyLimit layer runs innermost (after the
        // router-level 1 MiB layers below/above), so its extension value
        // is the one extractors see for this route only. The handler
        // additionally enforces the exact 25 MiB cap itself (413 JSON).
        .route(
            "/webmail/upload",
            post(routes::ui::webmail_upload).layer(DefaultBodyLimit::max(
                routes::ui::WEBMAIL_UPLOAD_MAX_BYTES + 64 * 1024,
            )),
        )
        .route(
            "/webmail/download/{blob_id}/{name}",
            get(routes::ui::webmail_download),
        )
        .layer(DefaultBodyLimit::max(middleware::API_BODY_LIMIT_BYTES));

    Router::new()
        .route("/", get(routes::ui::landing))
        .route("/admin", get(routes::ui::admin_dashboard))
        .route("/admin/{*rest}", get(routes::ui::spa_fallback))
        .route("/webmail", get(routes::ui::webmail_ui))
        .route("/webmail/{*rest}", get(routes::ui::spa_fallback))
        .route("/login", get(routes::ui::spa_fallback))
        .route("/calendar", get(routes::ui::spa_fallback))
        .route("/contacts", get(routes::ui::spa_fallback))
        .route("/assets/{*path}", get(routes::ui::web_asset))
        .route("/favicon.svg", get(routes::ui::web_favicon))
        .route("/healthz", get(routes::health::healthz))
        .route("/metrics", get(routes::health::metrics))
        .route(
            "/.well-known/openid-configuration",
            get(routes::oauth2::openid_configuration),
        )
        .route("/.well-known/jwks.json", get(routes::oauth2::jwks))
        .route(
            "/oauth2/authorize",
            get(routes::oauth2::authorize_get).post(routes::oauth2::authorize),
        )
        .route("/oauth2/token", post(routes::oauth2::token))
        .route(
            "/oauth2/userinfo",
            get(routes::oauth2::userinfo).post(routes::oauth2::userinfo),
        )
        .route("/oauth2/revoke", post(routes::oauth2::revoke))
        .route(
            "/.well-known/mta-sts.txt",
            get(routes::autodiscover::mta_sts_policy),
        )
        .route(
            "/autodiscover/autodiscover.xml",
            post(routes::autodiscover::outlook_autodiscover)
                .get(routes::autodiscover::outlook_autodiscover_get),
        )
        .route(
            "/.well-known/autoconfig/mail/config-v1.1.xml",
            get(routes::autodiscover::thunderbird_autoconfig),
        )
        .route(
            "/mail/config-v1.1.xml",
            get(routes::autodiscover::thunderbird_autoconfig),
        )
        .route(
            "/autodiscover/autodiscover.json",
            get(routes::autodiscover::outlook_autodiscover_json),
        )
        .route(
            "/.well-known/caldav",
            any(routes::autodiscover::dav_well_known),
        )
        .route(
            "/.well-known/carddav",
            any(routes::autodiscover::dav_well_known),
        )
        .route("/tls-rpt/report", post(routes::platform::tls_rpt_report))
        .route(
            "/mobileconfig",
            get(routes::autodiscover::apple_mobileconfig),
        )
        .route(
            "/.well-known/acme-challenge/{token}",
            get(routes::autodiscover::acme_http01_challenge),
        )
        .nest("/api/v1", api_v1)
        .layer(DefaultBodyLimit::max(middleware::API_BODY_LIMIT_BYTES))
        .layer(axum_mw::from_fn(middleware::csrf_middleware))
        .layer(axum_mw::from_fn_with_state(
            state.clone(),
            middleware::metrics_middleware,
        ))
        .layer(axum_mw::from_fn(middleware::security_headers_middleware))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
