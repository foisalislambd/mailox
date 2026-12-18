//! Axum HTTP router for Mailox: Admin REST API (`/api/v1/...`), Prometheus
//! `/metrics`, ACME HTTP-01 challenge endpoint, Outlook/Thunderbird/Apple
//! autodiscovery, and embedded Admin Dashboard & Webmail starter UI.

pub mod auth;
pub mod error;
pub mod routes;
pub mod state;

use axum::{
    routing::{delete, get, post},
    Router,
};
use tower_http::{cors::CorsLayer, trace::TraceLayer};

pub use state::AppState;

/// Construct the full Mailox HTTP router.
pub fn build_router(state: AppState) -> Router {
    let api_v1 = Router::new()
        .route("/health", get(routes::health::api_health))
        .route(
            "/domains",
            get(routes::domains::list_domains).post(routes::domains::create_domain),
        )
        .route(
            "/domains/{domain}",
            get(routes::domains::get_domain).delete(routes::domains::delete_domain),
        )
        .route(
            "/mailboxes",
            get(routes::mailboxes::list_mailboxes).post(routes::mailboxes::create_mailbox),
        )
        .route(
            "/mailboxes/{email}",
            get(routes::mailboxes::get_mailbox).delete(routes::mailboxes::delete_mailbox),
        )
        .route(
            "/aliases",
            get(routes::aliases::list_aliases).post(routes::aliases::create_alias),
        )
        .route("/aliases/{id}", delete(routes::aliases::delete_alias))
        .route("/dkim/{domain}", get(routes::dkim::list_dkim_keys))
        .route(
            "/dkim/{domain}/generate",
            post(routes::dkim::generate_dkim_key),
        )
        .route("/quarantine", get(routes::quarantine::list_quarantine))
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
        .route("/bans/{ip}", delete(routes::bans::delete_ban));

    Router::new()
        .route("/", get(routes::ui::landing))
        .route("/admin", get(routes::ui::admin_dashboard))
        .route("/webmail", get(routes::ui::webmail_ui))
        .route("/healthz", get(routes::health::healthz))
        .route("/metrics", get(routes::health::metrics))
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
            "/mobileconfig",
            get(routes::autodiscover::apple_mobileconfig),
        )
        .route(
            "/.well-known/acme-challenge/{token}",
            get(routes::autodiscover::acme_http01_challenge),
        )
        .nest("/api/v1", api_v1)
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
