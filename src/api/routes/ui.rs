//! Interactive Admin Console UI (`/admin`), Full JMAP + CalDAV/CardDAV Webmail Client UI
//! (`/webmail`), Vite SPA static asset serving (`MAILOX_WEB_DIST`), and authenticated Webmail
//! JMAP/DAV backend proxy endpoints.

use std::path::{Component, Path, PathBuf};

use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, Request, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{Html, IntoResponse, Response},
    Json,
};
use serde_json::Value;

use crate::api::{
    error::{ApiError, ApiResult},
    middleware::{
        csrf_cookie_header_value, extract_cookie, generate_csrf_token, SESSION_COOKIE_NAME,
    },
    state::AppState,
};
use crate::core::{password::hash_token, MailoxError};

/// Resolve the directory containing the built Vite SPA bundle (`index.html` + `assets/`).
/// Checks `MAILOX_WEB_DIST`, then `./web/dist`, then `/app/web/dist`.
fn resolve_web_dist_dir() -> Option<PathBuf> {
    let mut candidates = Vec::with_capacity(3);
    if let Ok(env_dir) = std::env::var("MAILOX_WEB_DIST") {
        let trimmed = env_dir.trim();
        if !trimmed.is_empty() {
            candidates.push(PathBuf::from(trimmed));
        }
    }
    candidates.push(PathBuf::from("web/dist"));
    candidates.push(PathBuf::from("/app/web/dist"));

    candidates
        .into_iter()
        .find(|dir| dir.join("index.html").is_file())
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("ico") => "image/x-icon",
        Some("json") => "application/json; charset=utf-8",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        _ => "application/octet-stream",
    }
}

async fn try_serve_vite_index() -> Option<Response> {
    let dist_dir = resolve_web_dist_dir()?;
    let html = tokio::fs::read_to_string(dist_dir.join("index.html"))
        .await
        .ok()?;
    Some(with_csrf_cookie(Html(html)))
}

async fn serve_static_relative(rel_path: &str, immutable: bool) -> Response {
    let Some(dist_dir) = resolve_web_dist_dir() else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let rel = Path::new(rel_path);
    if rel.is_absolute()
        || rel.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        })
    {
        return StatusCode::BAD_REQUEST.into_response();
    }

    let full_path = dist_dir.join(rel);
    match tokio::fs::read(&full_path).await {
        Ok(bytes) => {
            let cache = if immutable {
                "public, max-age=31536000, immutable"
            } else {
                "public, max-age=3600"
            };
            (
                StatusCode::OK,
                [
                    (header::CONTENT_TYPE, mime_for_path(&full_path)),
                    (header::CACHE_CONTROL, cache),
                ],
                bytes,
            )
                .into_response()
        }
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Serve hashed Vite assets under `/assets/{*path}`.
pub async fn web_asset(AxumPath(path): AxumPath<String>) -> Response {
    serve_static_relative(&format!("assets/{path}"), true).await
}

/// Serve `/favicon.svg` from the built Vite bundle when present.
pub async fn web_favicon() -> Response {
    serve_static_relative("favicon.svg", false).await
}

/// SPA fallback for nested `/admin/{*rest}` and `/webmail/{*rest}` routes.
pub async fn spa_fallback(State(state): State<AppState>) -> Response {
    if let Some(resp) = try_serve_vite_index().await {
        return resp;
    }
    admin_dashboard_embedded(&state)
}

pub async fn landing(State(state): State<AppState>) -> Response {
    if let Some(resp) = try_serve_vite_index().await {
        return resp;
    }
    landing_embedded(&state).into_response()
}

fn landing_embedded(state: &AppState) -> Html<String> {
    let host = &state.config.server.hostname;
    let display = &state.config.server.display_name;
    Html(format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>{display} — Mailox</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #0b1220; color: #e2e8f0; margin: 0; display: grid; place-items: center; min-height: 100vh; }}
    .card {{ background: #131c31; border: 1px solid #263452; border-radius: 16px; padding: 2.5rem; max-width: 560px; width: 92%; box-shadow: 0 20px 60px rgba(0,0,0,0.45); }}
    h1 {{ margin: 0 0 .5rem; font-size: 1.85rem; }}
    p {{ color: #94a3b8; line-height: 1.6; }}
    .links {{ display: flex; gap: 1rem; margin-top: 1.5rem; flex-wrap: wrap; }}
    a {{ background: #3b82f6; color: #fff; text-decoration: none; padding: .75rem 1.25rem; border-radius: 10px; font-weight: 600; }}
    a.secondary {{ background: #1e293b; border: 1px solid #334155; }}
    .meta {{ margin-top: 1.5rem; font-size: .85rem; color: #64748b; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>Mailox Mail Suite</h1>
    <p>Unified Rust mail platform orchestrating <strong>mxwire</strong> (SMTP), <strong>dovecrate</strong> (IMAP/LMTP/JMAP/Sieve), <strong>mxshield</strong> (Anti-Spam/DKIM/DMARC), and <strong>davbay</strong> (CalDAV/CardDAV).</p>
    <div class="links">
      <a href="/admin">Admin Console</a>
      <a href="/webmail" class="secondary">Webmail &amp; Calendar</a>
      <a href="/metrics" class="secondary">Prometheus Metrics</a>
    </div>
    <div class="meta">Host: {host} &middot; OpenID Discovery: /.well-known/openid-configuration</div>
  </div>
</body>
</html>"#
    ))
}

/// Interactive Single-Page Admin Console wired directly to `/api/v1/*`.
fn with_csrf_cookie(html: Html<String>) -> Response {
    let mut resp = html.into_response();
    let token = generate_csrf_token();
    if let Ok(val) = HeaderValue::from_str(&csrf_cookie_header_value(&token)) {
        resp.headers_mut().append(header::SET_COOKIE, val);
    }
    resp
}

pub async fn admin_dashboard(State(state): State<AppState>) -> Response {
    if let Some(resp) = try_serve_vite_index().await {
        return resp;
    }
    admin_dashboard_embedded(&state)
}

fn admin_dashboard_embedded(state: &AppState) -> Response {
    let host = &state.config.server.hostname;
    with_csrf_cookie(Html(format!(
        r##"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Mailox Admin Console — {host}</title>
  <style>
    :root {{ --bg:#0b1220; --panel:#121b2e; --border:#23314d; --text:#e2e8f0; --muted:#94a3b8; --accent:#3b82f6; --ok:#22c55e; --warn:#f59e0b; --err:#ef4444; }}
    * {{ box-sizing:border-box; }}
    body {{ margin:0; font-family:system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); display:flex; min-height:100vh; }}
    nav {{ width:240px; background:var(--panel); border-right:1px solid var(--border); padding:1.25rem; display:flex; flex-direction:column; gap:.4rem; }}
    nav h2 {{ margin:0 0 1rem; font-size:1.15rem; color:#fff; }}
    nav button {{ background:transparent; border:1px solid transparent; color:var(--muted); text-align:left; padding:.6rem .75rem; border-radius:8px; cursor:pointer; font-size:.92rem; }}
    nav button.active, nav button:hover {{ background:#1d2b47; color:#fff; border-color:var(--border); }}
    main {{ flex:1; padding:1.5rem 2rem; overflow:auto; }}
    .topbar {{ display:flex; justify-content:space-between; align-items:center; margin-bottom:1.5rem; gap:1rem; flex-wrap:wrap; }}
    .auth-box {{ display:flex; gap:.5rem; align-items:center; }}
    input, select, textarea {{ background:#0b1220; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:.5rem .75rem; }}
    button.primary {{ background:var(--accent); color:#fff; border:none; padding:.55rem 1rem; border-radius:8px; cursor:pointer; font-weight:600; }}
    button.danger {{ background:var(--err); color:#fff; border:none; padding:.35rem .7rem; border-radius:6px; cursor:pointer; }}
    .grid {{ display:grid; grid-template-columns:repeat(auto-fit,minmax(210px,1fr)); gap:1rem; margin-bottom:1.5rem; }}
    .card {{ background:var(--panel); border:1px solid var(--border); border-radius:12px; padding:1rem 1.25rem; }}
    .badge {{ display:inline-block; padding:.2rem .55rem; border-radius:999px; font-size:.78rem; font-weight:600; }}
    .badge.healthy {{ background:rgba(34,197,94,.18); color:var(--ok); }}
    .badge.degraded {{ background:rgba(245,158,11,.18); color:var(--warn); }}
    .badge.unhealthy {{ background:rgba(239,68,68,.18); color:var(--err); }}
    table {{ width:100%; border-collapse:collapse; margin-top:.75rem; }}
    th, td {{ text-align:left; padding:.6rem .75rem; border-bottom:1px solid var(--border); font-size:.9rem; }}
    th {{ color:var(--muted); font-weight:600; }}
    section.tab {{ display:none; }}
    section.tab.active {{ display:block; }}
    form.inline {{ display:flex; gap:.5rem; flex-wrap:wrap; margin-bottom:1rem; }}
    pre.dns {{ background:#090f1c; padding:.5rem; border-radius:6px; font-size:.8rem; overflow:auto; }}
  </style>
</head>
<body>
  <nav>
    <h2>Mailox Admin</h2>
    <button class="active" data-tab="overview">Watchdog &amp; Health</button>
    <button data-tab="domains">Domains</button>
    <button data-tab="mailboxes">Mailboxes &amp; 2FA</button>
    <button data-tab="aliases">Aliases</button>
    <button data-tab="dkim">DKIM Keys</button>
    <button data-tab="quarantine">Quarantine</button>
    <button data-tab="mailq">Mail Queue</button>
    <button data-tab="bans">Bans &amp; Guard</button>
    <button data-tab="routing">Routing &amp; Policies</button>
    <button data-tab="rbac">RBAC &amp; Audit</button>
    <button data-tab="oauth2">OAuth2 / OIDC</button>
  </nav>
  <main>
    <div class="topbar">
      <div><strong>{host}</strong> &middot; Mailox Control Plane</div>
      <div class="auth-box">
        <input id="apiKeyInput" type="password" placeholder="X-API-Key" />
        <button class="primary" id="saveKeyBtn">Connect</button>
      </div>
    </div>
    <section id="tab-overview" class="tab active"><h3>6-Component Watchdog Health</h3><div id="healthGrid" class="grid"></div></section>
    <section id="tab-domains" class="tab"><h3>Hosted Domains</h3><form id="domainForm" class="inline"><input name="domain" placeholder="example.com" required /><input name="description" placeholder="Description" /><button class="primary" type="submit">Add Domain</button></form><div class="card"><table id="domainsTable"><thead><tr><th>Domain</th><th>Description</th><th>Quota</th><th>Action</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-mailboxes" class="tab"><h3>Mailboxes</h3><form id="mailboxForm" class="inline"><input name="local_part" placeholder="alice" required /><input name="domain" placeholder="example.com" required /><input name="password" type="password" placeholder="Password (min 8)" required /><button class="primary" type="submit">Create Mailbox</button></form><div class="card"><table id="mailboxesTable"><thead><tr><th>Email</th><th>Display Name</th><th>Usage</th><th>Action</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-aliases" class="tab"><h3>Aliases &amp; Catch-Alls</h3><form id="aliasForm" class="inline"><input name="address" placeholder="sales@example.com" required /><input name="goto" placeholder="alice@example.com" required /><input name="domain" placeholder="example.com" required /><button class="primary" type="submit">Add Alias</button></form><div class="card"><table id="aliasesTable"><thead><tr><th>Address</th><th>Goto</th><th>Catch-All</th><th>Action</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-dkim" class="tab"><h3>DKIM Signing Keys (Ed25519 / RSA-2048 / RSA-4096)</h3><form id="dkimForm" class="inline"><input name="domain" placeholder="example.com" required /><input name="selector" value="mailox" required /><select name="algorithm"><option value="ed25519">Ed25519</option><option value="rsa2048">RSA-2048</option><option value="rsa4096">RSA-4096</option></select><button class="primary" type="submit">Generate Key</button><button class="primary" type="button" id="rotateDkimBtn">Rotate Key</button></form><div id="dkimList" class="card"></div></section>
    <section id="tab-quarantine" class="tab"><h3>Quarantine Queue</h3><button class="primary" id="sendDigestBtn">Send Quarantine Digest</button><div class="card"><table id="quarantineTable"><thead><tr><th>Sender</th><th>Recipient</th><th>Subject</th><th>Score</th><th>Status</th><th>Action</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-mailq" class="tab"><h3>Outbound Mail Queue (mxwire)</h3><button class="primary" id="flushQueueBtn">Flush Queue Now</button><div class="card"><table id="mailqTable"><thead><tr><th>ID</th><th>Sender</th><th>Recipients</th><th>Attempts</th><th>Action</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-bans" class="tab"><h3>Brute-Force Bans (mailox-guard)</h3><div class="card"><table id="bansTable"><thead><tr><th>IP</th><th>Service</th><th>Reason</th><th>Expires</th><th>Action</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-routing" class="tab"><h3>Transports, Relayhosts, TLS Policies, BCC &amp; Spam Policies</h3><div id="routingSummary" class="card"></div></section>
    <section id="tab-rbac" class="tab"><h3>Domain Admins RBAC &amp; Audit Logs</h3><div class="card"><table id="auditTable"><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Details</th></tr></thead><tbody></tbody></table></div></section>
    <section id="tab-oauth2" class="tab"><h3>OAuth2 / OIDC SSO Clients</h3><div class="card"><table id="oauthTable"><thead><tr><th>Client ID</th><th>Name</th><th>Redirect URIs</th><th>Scopes</th></tr></thead><tbody></tbody></table></div></section>
  </main>
  <script>
    let apiKey = localStorage.getItem("mailox_api_key") || "";
    document.getElementById("apiKeyInput").value = apiKey;
    document.getElementById("saveKeyBtn").onclick = function() {{ apiKey = document.getElementById("apiKeyInput").value.trim(); localStorage.setItem("mailox_api_key", apiKey); refreshAll(); }};
    async function api(path, opts) {{ opts = opts || {{}}; const headers = Object.assign({{"Content-Type":"application/json","X-API-Key": apiKey}}, opts.headers || {{}}); const res = await fetch("/api/v1" + path, Object.assign({{}}, opts, {{headers: headers}})); if (res.status === 204) return null; return res.json(); }}
    document.querySelectorAll("nav button").forEach(function(btn) {{ btn.onclick = function() {{ document.querySelectorAll("nav button").forEach(function(b) {{ b.classList.remove("active"); }}); document.querySelectorAll("section.tab").forEach(function(s) {{ s.classList.remove("active"); }}); btn.classList.add("active"); document.getElementById("tab-" + btn.dataset.tab).classList.add("active"); }}; }});
    async function refreshAll() {{ if (!apiKey) return; const health = await api("/health"); document.getElementById("healthGrid").innerHTML = (health.services || []).map(function(s) {{ return "<div class=card><strong>" + s.name + "</strong><div><span class=badge>" + s.status + "</span></div><small>" + s.detail + "</small></div>"; }}).join(""); const domains = await api("/domains"); document.querySelector("#domainsTable tbody").innerHTML = (domains || []).map(function(d) {{ return "<tr><td>" + d.domain + "</td><td>" + d.description + "</td><td>" + d.max_domain_quota_bytes + "</td><td><button class=danger onclick=delDomain('" + d.domain + "')>Delete</button></td></tr>"; }}).join(""); }}
    window.delDomain = async function(d) {{ await api("/domains/" + encodeURIComponent(d), {{method:"DELETE"}}); refreshAll(); }};
    document.getElementById("domainForm").onsubmit = async function(ev) {{ ev.preventDefault(); const f = new FormData(ev.target); await api("/domains", {{method:"POST", body:JSON.stringify({{domain:f.get("domain"), description:f.get("description")}})}}); refreshAll(); }};
    document.getElementById("mailboxForm").onsubmit = async function(ev) {{ ev.preventDefault(); const f = new FormData(ev.target); await api("/mailboxes", {{method:"POST", body:JSON.stringify({{local_part:f.get("local_part"), domain:f.get("domain"), password:f.get("password")}})}}); refreshAll(); }};
    document.getElementById("aliasForm").onsubmit = async function(ev) {{ ev.preventDefault(); const f = new FormData(ev.target); await api("/aliases", {{method:"POST", body:JSON.stringify({{address:f.get("address"), goto:[f.get("goto")], domain:f.get("domain")}})}}); refreshAll(); }};
    document.getElementById("dkimForm").onsubmit = async function(ev) {{ ev.preventDefault(); const f = new FormData(ev.target); const key = await api("/dkim/" + encodeURIComponent(f.get("domain")) + "/generate", {{method:"POST", body:JSON.stringify({{selector:f.get("selector"), algorithm:f.get("algorithm")}})}}); document.getElementById("dkimList").innerHTML = "<pre class=dns>" + key.dns_txt_record + "</pre>"; }};
    document.getElementById("rotateDkimBtn").onclick = async function() {{ const f = new FormData(document.getElementById("dkimForm")); const res = await api("/dkim/" + encodeURIComponent(f.get("domain")) + "/rotate", {{method:"POST", body:JSON.stringify({{selector_prefix:f.get("selector"), algorithm:f.get("algorithm")}})}}); document.getElementById("dkimList").innerHTML = "<pre class=dns>" + res.active_key.dns_txt_record + "</pre>"; }};
    document.getElementById("flushQueueBtn").onclick = async function() {{ await api("/mailq/flush", {{method:"POST"}}); refreshAll(); }};
    document.getElementById("sendDigestBtn").onclick = async function() {{ await api("/quarantine/digest", {{method:"POST"}}); }};
    refreshAll();
  </script>
</body>
</html>"##
    )))
}

/// Full JMAP-backed Webmail + CalDAV Calendar + CardDAV Contacts Client UI.
pub async fn webmail_ui(State(state): State<AppState>) -> Response {
    if let Some(resp) = try_serve_vite_index().await {
        return resp;
    }
    webmail_ui_embedded(&state)
}

fn webmail_ui_embedded(state: &AppState) -> Response {
    let host = &state.config.server.hostname;
    let jmap_url = &state.config.engines.dovecrate_jmap_url;
    let dav_url = &state.config.engines.davbay_http_url;
    with_csrf_cookie(Html(format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Mailox Webmail — {host}</title>
  <style>
    :root {{ --bg:#0b1220; --panel:#121b2e; --border:#23314d; --text:#e2e8f0; --muted:#94a3b8; --accent:#3b82f6; }}
    * {{ box-sizing:border-box; }}
    body {{ margin:0; font-family:system-ui,-apple-system,sans-serif; background:var(--bg); color:var(--text); display:grid; grid-template-columns:230px 320px 1fr; min-height:100vh; }}
    aside {{ background:var(--panel); border-right:1px solid var(--border); padding:1rem; display:flex; flex-direction:column; gap:.5rem; }}
    .mode-switch {{ display:flex; gap:.4rem; margin-bottom:.75rem; }}
    .mode-switch button {{ flex:1; background:#1b2842; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:.45rem; cursor:pointer; }}
    .mode-switch button.active {{ background:var(--accent); border-color:var(--accent); }}
    .folder {{ background:transparent; border:none; color:var(--text); text-align:left; padding:.55rem .75rem; border-radius:8px; cursor:pointer; }}
    .folder:hover, .folder.active {{ background:#1d2b47; }}
    .list {{ border-right:1px solid var(--border); padding:1rem; overflow:auto; }}
    .reader {{ padding:1.5rem; overflow:auto; }}
    input, textarea {{ width:100%; background:#0b1220; color:var(--text); border:1px solid var(--border); border-radius:8px; padding:.55rem; margin-bottom:.6rem; }}
    button.primary {{ background:var(--accent); color:#fff; border:none; padding:.6rem 1rem; border-radius:8px; cursor:pointer; font-weight:600; }}
    .meta {{ color:var(--muted); font-size:.85rem; }}
  </style>
</head>
<body>
  <aside>
    <h3>Mailox Webmail</h3>
    <div class="mode-switch">
      <button class="active" data-mode="mail">Mail</button>
      <button data-mode="calendar">Calendar</button>
      <button data-mode="contacts">Contacts</button>
    </div>
    <button class="primary" id="composeBtn">+ Compose</button>
    <button class="folder active" data-role="inbox">Inbox</button>
    <button class="folder" data-role="sent">Sent</button>
    <button class="folder" data-role="drafts">Drafts</button>
    <button class="folder" data-role="junk">Junk</button>
    <button class="folder" data-role="trash">Trash</button>
    <div class="meta" style="margin-top:auto;">JMAP: {jmap_url}<br/>CalDAV/CardDAV: {dav_url}</div>
  </aside>
  <section class="list">
    <input id="searchBox" placeholder="Search mail (JMAP / Tantivy FTS)..." />
    <div id="itemList"></div>
  </section>
  <section class="reader">
    <div id="readerPane">
      <h2>Welcome to Mailox Webmail</h2>
      <p class="meta">RFC 8621 JMAP Mail &middot; RFC 4791 CalDAV Calendar &middot; RFC 6352 CardDAV Contacts</p><p class="meta">This is the embedded fallback UI (built web panel not found). Sign in with a mailbox account; compose below sends through the real JMAP proxy and reports the server result. Folder/calendar/contacts browsing needs the full panel.</p>
    </div>
    <form id="composeForm" style="display:none;">
      <h3>New Message (JMAP EmailSubmission/set)</h3>
      <input name="to" placeholder="To: recipient@example.com" required />
      <input name="subject" placeholder="Subject" required />
      <textarea name="body" rows="10" placeholder="Write your message..."></textarea>
      <button class="primary" type="submit">Send Message</button>
      <p class="meta" id="composeStatus"></p>
    </form>
  </section>
  <script>
    const apiKey = localStorage.getItem("mailox_api_key") || "";
    async function jmapCall(methodCalls) {{ const res = await fetch("/api/v1/webmail/jmap", {{ method: "POST", headers: {{"Content-Type":"application/json","X-API-Key": apiKey}}, body: JSON.stringify({{ using: ["urn:ietf:params:jmap:core","urn:ietf:params:jmap:mail","urn:ietf:params:jmap:submission"], methodCalls: methodCalls }}) }}); return res.json(); }}
    document.getElementById("composeBtn").onclick = function() {{ document.getElementById("readerPane").style.display = "none"; document.getElementById("composeForm").style.display = "block"; }};
    document.getElementById("composeForm").onsubmit = async function(ev) {{ ev.preventDefault(); const f = new FormData(ev.target); const st = document.getElementById("composeStatus"); st.textContent = "Sending…"; try {{ const res = await jmapCall([["EmailSubmission/set", {{ create: {{ s1: {{ to: f.get("to"), subject: f.get("subject"), body: f.get("body") }} }} }}, "c1"]]); const r = res && res.methodResponses && res.methodResponses[0]; const ok = r && r[0] === "EmailSubmission/set" && r[1] && r[1].created && r[1].created.s1; if (ok) {{ st.textContent = "Sent."; document.getElementById("composeForm").style.display = "none"; document.getElementById("readerPane").style.display = "block"; }} else {{ st.textContent = "Send failed: " + JSON.stringify((res && (res.message || res.error)) || (r && r[1]) || res); }} }} catch (e) {{ st.textContent = "Send failed: " + e; }} }};
  </script>
</body>
</html>"#
    )))
}

/// Identity resolved for webmail/calendar/contacts.
///
/// Unlike `AuthenticatedAdmin` (admin sessions + API keys only), this also
/// accepts a *mailbox* session from `POST /api/v1/auth/login`, which is who
/// actually uses webmail. The session carries only the username — there is
/// no plaintext mailbox password available here, and none is needed:
/// this proxy authenticates the panel session, pins every forwarded
/// call to that user's own account/principal, and identifies to the
/// internal engines with their shared service secrets (dovecrate JMAP
/// Bearer secret with `X-Dovecrate-Account`; davbay DAV service token
/// with `X-Davbay-Principal`). Direct DAV clients instead use HTTP Basic
/// with the mailbox password / app password against davbay itself.
#[derive(Debug, Clone)]
struct WebmailUser {
    username: String,
    is_admin: bool,
    impersonated_by: Option<String>,
}

fn webmail_token(headers: &HeaderMap) -> Option<String> {
    if let Some(v) = headers.get("x-api-key").and_then(|v| v.to_str().ok()) {
        if !v.trim().is_empty() {
            return Some(v.trim().to_string());
        }
    }
    if let Some(v) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        if let Some(b) = v
            .strip_prefix("Bearer ")
            .or_else(|| v.strip_prefix("bearer "))
        {
            if !b.trim().is_empty() {
                return Some(b.trim().to_string());
            }
        }
    }
    extract_cookie(headers, SESSION_COOKIE_NAME)
}

async fn authenticate_webmail(state: &AppState, headers: &HeaderMap) -> ApiResult<WebmailUser> {
    // Browser session first: the panel also sends a stored API key, and an
    // impersonated (or plain mailbox) cookie session must open that
    // mailbox's webmail, not the API key owner's (admin, no mailbox).
    if let Some(cookie) = extract_cookie(headers, SESSION_COOKIE_NAME) {
        if let Some(session) = state
            .repo
            .find_session_by_hash(&hash_token(&cookie))
            .await?
            .filter(|s| s.expires_at > chrono::Utc::now())
        {
            // An impersonated session dies with its impersonator.
            if let Some(impersonator) = &session.impersonated_by {
                let ok = state.repo.get_admin(impersonator).await?.is_some_and(|a| {
                    a.active && a.role == crate::core::models::AdminRole::SuperAdmin
                });
                if !ok {
                    return Err(ApiError(MailoxError::Unauthorized(
                        "impersonating admin is no longer active; sign in again".into(),
                    )));
                }
            }
            return Ok(WebmailUser {
                username: session.username,
                is_admin: session.is_admin,
                impersonated_by: session.impersonated_by,
            });
        }
    }
    let token = webmail_token(headers).ok_or_else(|| {
        ApiError(MailoxError::Unauthorized(
            "login required: sign in with a mailbox account".into(),
        ))
    })?;
    if let Some(bootstrap) = state.config.server.bootstrap_api_key.as_deref() {
        if !bootstrap.is_empty() && token == bootstrap {
            return Ok(WebmailUser {
                username: "bootstrap-admin".into(),
                is_admin: true,
                impersonated_by: None,
            });
        }
    }
    let digest = hash_token(&token);
    if let Some(session) = state.repo.find_session_by_hash(&digest).await? {
        if session.expires_at > chrono::Utc::now() {
            return Ok(WebmailUser {
                username: session.username,
                is_admin: session.is_admin,
                impersonated_by: session.impersonated_by,
            });
        }
    }
    if let Some(api_key) = state.repo.find_api_key_by_hash(&digest).await? {
        if api_key.active
            && api_key
                .expires_at
                .is_none_or(|exp| exp > chrono::Utc::now())
        {
            return Ok(WebmailUser {
                username: api_key.owner_username,
                is_admin: true,
                impersonated_by: None,
            });
        }
    }
    Err(ApiError(MailoxError::Unauthorized(
        "invalid or expired session: sign in again".into(),
    )))
}

fn json_error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(serde_json::json!({ "error": code, "message": message })),
    )
        .into_response()
}

/// The signed-in user must own an active mailbox to use mail/DAV. An admin
/// session without a mailbox gets an honest 403, not fabricated folders.
async fn require_mailbox(
    state: &AppState,
    user: &WebmailUser,
) -> Result<crate::core::models::Mailbox, Response> {
    match state.repo.get_mailbox(&user.username).await {
        Ok(Some(mailbox)) if mailbox.active => Ok(mailbox),
        Ok(Some(_)) => Err(json_error(
            StatusCode::FORBIDDEN,
            "mailbox_inactive",
            &format!("mailbox {} is inactive", user.username),
        )),
        Ok(None) => Err(json_error(
            StatusCode::FORBIDDEN,
            "no_mailbox",
            &format!(
                "signed in as {} ({}), which has no mailbox; sign in with a mailbox account to use webmail/calendar/contacts",
                user.username,
                if user.is_admin { "admin" } else { "user" }
            ),
        )),
        Err(e) => Err(ApiError(e).into_response()),
    }
}

fn engine_client(state: &AppState) -> reqwest::Client {
    reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(
            state.config.engines.request_timeout_secs.max(5),
        ))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

/// Authenticated webmail proxy: `POST /api/v1/webmail/jmap`.
///
/// Three request shapes (the DAV/whoami shapes ride this route because it is
/// the only webmail POST route registered in `api::mod`; registering
/// `POST /api/v1/webmail/dav/proxy` to this same handler would also work):
/// - `{ "whoami": true }` → signed-in identity + mailbox summary.
/// - `{ "davProxy": { method, path, body?, contentType?, depth? } }` →
///   forwards one CalDAV/CardDAV request to davbay, pinned to the user's
///   own principal/calendar/addressbook paths. Returns
///   `{ status, contentType, etag, body }` with davbay's real status.
/// - otherwise a JMAP request (`using` + `methodCalls`), forwarded to
///   dovecrate with every `accountId` (and submission envelope sender /
///   created-message `from`) pinned to the signed-in mailbox.
///
/// No canned responses: when engines are not in live mode, or the engine is
/// unreachable/errors, this returns 503/502 with the real reason.
pub async fn webmail_jmap_proxy(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(mut payload): Json<Value>,
) -> Response {
    let user = match authenticate_webmail(&state, &headers).await {
        Ok(u) => u,
        Err(e) => return e.into_response(),
    };

    if payload.get("whoami").and_then(Value::as_bool) == Some(true) {
        let mailbox = state
            .repo
            .get_mailbox(&user.username)
            .await
            .ok()
            .flatten()
            .map(|m| {
                serde_json::json!({
                    "username": m.username,
                    "displayName": m.display_name,
                    "quotaBytes": m.quota_bytes,
                    "usedBytes": m.used_bytes,
                    "active": m.active,
                    "davAccess": m.dav_access,
                })
            });
        return Json(serde_json::json!({
            "username": user.username,
            "isAdmin": user.is_admin,
            "impersonatedBy": user.impersonated_by,
            "mailbox": mailbox,
            "liveEngines": state.config.engines.live_mode,
        }))
        .into_response();
    }

    if let Some(dav) = payload.get("davProxy").cloned() {
        return webmail_dav_forward(&state, &user, &dav).await;
    }

    // --- JMAP ---
    let mailbox = match require_mailbox(&state, &user).await {
        Ok(m) => m,
        Err(resp) => return resp,
    };
    if !state.config.engines.live_mode {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "engines_not_live",
            "mail engines are not in live mode (MAILOX_LIVE_ENGINES); webmail cannot load real mail",
        );
    }
    let Some(calls) = payload.get_mut("methodCalls").and_then(Value::as_array_mut) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "bad_jmap_request",
            "JMAP request must contain a methodCalls array",
        );
    };
    // Pin every call to the signed-in account; never trust a client-supplied
    // accountId (that would let one mailbox read another's mail).
    for call in calls.iter_mut() {
        let Some(parts) = call.as_array_mut() else {
            continue;
        };
        let method = parts
            .first()
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let Some(args) = parts.get_mut(1).and_then(Value::as_object_mut) else {
            continue;
        };
        args.insert("accountId".into(), Value::String(mailbox.username.clone()));
        if method == "EmailSubmission/set" {
            if let Some(create) = args.get_mut("create").and_then(Value::as_object_mut) {
                for submission in create.values_mut() {
                    if let Some(envelope) = submission
                        .get_mut("envelope")
                        .and_then(Value::as_object_mut)
                    {
                        envelope.insert(
                            "mailFrom".into(),
                            serde_json::json!({ "email": mailbox.username }),
                        );
                    }
                }
            }
        }
        if method == "Email/set" {
            if let Some(create) = args.get_mut("create").and_then(Value::as_object_mut) {
                for email in create.values_mut() {
                    if let Some(obj) = email.as_object_mut() {
                        let name = if mailbox.display_name.trim().is_empty() {
                            Value::Null
                        } else {
                            Value::String(mailbox.display_name.clone())
                        };
                        obj.insert(
                            "from".into(),
                            serde_json::json!([{ "name": name, "email": mailbox.username }]),
                        );
                    }
                }
            }
        }
    }

    let url = format!(
        "{}/jmap",
        state
            .config
            .engines
            .dovecrate_jmap_url
            .trim_end_matches('/')
    );
    // dovecrate JMAP service auth: Bearer secret + X-Dovecrate-Account.
    // Mailox never holds mailbox plaintext after creation, so without the
    // secret this fails loudly instead of faking a session.
    let Some(secret) = &state.config.engines.dovecrate_jmap_service_secret else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "jmap_service_secret_missing",
            "DOVECRATE_JMAP_SERVICE_SECRET is not configured; webmail JMAP cannot authenticate to dovecrate",
        );
    };
    let request = engine_client(&state)
        .post(&url)
        .bearer_auth(secret)
        .header("X-Dovecrate-Account", &mailbox.username);
    match request.json(&payload).send().await {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if !status.is_success() {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    "jmap_engine_error",
                    &format!(
                        "dovecrate JMAP returned HTTP {status}: {}",
                        text.chars().take(300).collect::<String>()
                    ),
                );
            }
            match serde_json::from_str::<Value>(&text) {
                Ok(json) => Json(json).into_response(),
                Err(_) => json_error(
                    StatusCode::BAD_GATEWAY,
                    "jmap_engine_error",
                    "dovecrate JMAP returned a non-JSON response",
                ),
            }
        }
        Err(e) => json_error(
            StatusCode::BAD_GATEWAY,
            "jmap_engine_unreachable",
            &format!("dovecrate JMAP unreachable at {url}: {e}"),
        ),
    }
}

/// Forward one DAV request to davbay, restricted to the signed-in user's
/// own collections. The path is validated segment-by-segment after
/// percent-decoding so `..`/encoded separators cannot escape the user's
/// principal.
async fn webmail_dav_forward(state: &AppState, user: &WebmailUser, dav: &Value) -> Response {
    let mailbox = match require_mailbox(state, user).await {
        Ok(m) => m,
        Err(resp) => return resp,
    };
    if !mailbox.dav_access {
        return json_error(
            StatusCode::FORBIDDEN,
            "dav_access_disabled",
            &format!("DAV access is disabled for mailbox {}", mailbox.username),
        );
    }
    if !state.config.engines.live_mode {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "engines_not_live",
            "mail engines are not in live mode (MAILOX_LIVE_ENGINES); calendar/contacts cannot load real data",
        );
    }
    let method_name = dav
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_ascii_uppercase();
    if !matches!(
        method_name.as_str(),
        "PROPFIND" | "REPORT" | "GET" | "PUT" | "DELETE" | "MKCOL" | "MKCALENDAR"
    ) {
        return json_error(
            StatusCode::BAD_REQUEST,
            "bad_dav_method",
            &format!("DAV method {method_name:?} is not allowed through this proxy"),
        );
    }
    let raw_path = dav.get("path").and_then(Value::as_str).unwrap_or("");
    let decoded = percent_decode(raw_path);
    let allowed_prefixes = [
        format!("/dav/principals/{}/", mailbox.username),
        format!("/dav/calendars/{}/", mailbox.username),
        format!("/dav/addressbooks/{}/", mailbox.username),
        format!("/dav/principals/{}", mailbox.username),
        format!("/dav/calendars/{}", mailbox.username),
        format!("/dav/addressbooks/{}", mailbox.username),
    ];
    let path_ok = !decoded.contains("..")
        && !decoded.contains('\\')
        && allowed_prefixes.iter().any(|p| {
            decoded == *p
                || (p.ends_with('/') && decoded.starts_with(p.as_str()))
                || decoded.starts_with(&format!("{p}/"))
        });
    if !path_ok {
        return json_error(
            StatusCode::FORBIDDEN,
            "dav_path_forbidden",
            &format!(
                "DAV path must stay under your own collections (/dav/calendars/{}/, /dav/addressbooks/{}/)",
                mailbox.username, mailbox.username
            ),
        );
    }
    let Ok(method) = reqwest::Method::from_bytes(method_name.as_bytes()) else {
        return json_error(
            StatusCode::BAD_REQUEST,
            "bad_dav_method",
            "invalid DAV method",
        );
    };
    let url = format!(
        "{}{}",
        state.config.engines.davbay_http_url.trim_end_matches('/'),
        raw_path
    );
    // davbay requires auth on every DAV request; the panel session has
    // no mailbox plaintext, so identify via the shared service token +
    // the pinned principal (davbay impersonation). Without this every
    // webmail calendar/contacts call 401'd.
    let Some(service_token) = state
        .config
        .engines
        .davbay_service_token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    else {
        return json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "dav_service_token_missing",
            "DAVBAY_SERVICE_TOKEN is not configured; webmail calendar/contacts cannot authenticate to davbay",
        );
    };
    let mut req = engine_client(state)
        .request(method, &url)
        .header("X-Service-Token", service_token)
        .header("X-Davbay-Principal", &mailbox.username);
    if let Some(ct) = dav.get("contentType").and_then(Value::as_str) {
        req = req.header(header::CONTENT_TYPE, ct);
    }
    if let Some(depth) = dav.get("depth").and_then(Value::as_str) {
        if matches!(depth, "0" | "1" | "infinity") {
            req = req.header("Depth", depth);
        }
    }
    if let Some(body) = dav.get("body").and_then(Value::as_str) {
        req = req.body(body.to_string());
    }
    match req.send().await {
        Ok(resp) => {
            let status = resp.status().as_u16();
            let content_type = resp
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .to_string();
            let etag = resp
                .headers()
                .get(header::ETAG)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string);
            let body = resp.text().await.unwrap_or_default();
            Json(serde_json::json!({
                "status": status,
                "contentType": content_type,
                "etag": etag,
                "body": body,
            }))
            .into_response()
        }
        Err(e) => json_error(
            StatusCode::BAD_GATEWAY,
            "dav_engine_unreachable",
            &format!("davbay unreachable: {e}"),
        ),
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
            if let Ok(v) = u8::from_str_radix(hex, 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// CalDAV / CardDAV discovery paths for the signed-in mailbox user
/// (relative paths; the panel prefixes its own origin when displaying).
pub async fn webmail_dav_summary(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> ApiResult<Json<Value>> {
    let user = authenticate_webmail(&state, &headers).await?;
    Ok(Json(serde_json::json!({
        "username": user.username,
        "principal": format!("/dav/principals/{}/", user.username),
        "caldav_url": format!("/dav/calendars/{}/", user.username),
        "carddav_url": format!("/dav/addressbooks/{}/", user.username),
        "well_known_caldav": "/.well-known/caldav",
        "well_known_carddav": "/.well-known/carddav",
        "live_engines": state.config.engines.live_mode,
    })))
}

// ---------------------------------------------------------- attachments

/// Per-file webmail attachment upload cap (25 MiB). The compose UI enforces
/// the same total across staged files; this is the server-side hard limit.
pub const WEBMAIL_UPLOAD_MAX_BYTES: usize = 25 * 1024 * 1024;

/// Percent-encode one URL path segment. `:` and `@` stay literal: both are
/// valid `pchar`s and appear in dovecrate blobIds (`{message_id}:att-N`)
/// and account names (email addresses).
fn encode_path_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for &b in s.as_bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' | b':' | b'@' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Filename safe for a Content-Disposition header: no path separators,
/// quotes, or control characters; never empty.
fn sanitize_filename(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_control() || c == '"' { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "attachment".to_string()
    } else {
        trimmed.to_string()
    }
}

fn content_disposition(kind: &str, filename: &str) -> String {
    // ASCII fallback + RFC 5987 filename* for non-ASCII names.
    let ascii: String = filename
        .chars()
        .map(|c| if c.is_ascii() { c } else { '_' })
        .collect();
    format!(
        "{kind}; filename=\"{ascii}\"; filename*=UTF-8''{}",
        encode_path_segment(filename)
    )
}

/// Client for attachment transfers: the shared engine timeout (default
/// 10 s) is too tight for a 25 MiB file on a slow link.
fn attachment_client(state: &AppState) -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(
            state.config.engines.request_timeout_secs.max(300),
        ))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new())
}

/// Shared gate for upload/download: signed-in mailbox user, live engines,
/// and the dovecrate JMAP service secret. Returns (mailbox, secret).
async fn attachment_context(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(crate::core::models::Mailbox, String), Response> {
    let user = authenticate_webmail(state, headers)
        .await
        .map_err(IntoResponse::into_response)?;
    let mailbox = require_mailbox(state, &user).await?;
    if !state.config.engines.live_mode {
        return Err(json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "engines_not_live",
            "mail engines are not in live mode (MAILOX_LIVE_ENGINES); webmail attachments are unavailable",
        ));
    }
    let Some(secret) = &state.config.engines.dovecrate_jmap_service_secret else {
        return Err(json_error(
            StatusCode::SERVICE_UNAVAILABLE,
            "jmap_service_secret_missing",
            "DOVECRATE_JMAP_SERVICE_SECRET is not configured; webmail attachments cannot authenticate to dovecrate",
        ));
    };
    Ok((mailbox, secret.clone()))
}

fn dovecrate_base(state: &AppState) -> &str {
    state
        .config
        .engines
        .dovecrate_jmap_url
        .trim_end_matches('/')
}

fn attachment_too_large() -> Response {
    json_error(
        StatusCode::PAYLOAD_TOO_LARGE,
        "attachment_too_large",
        &format!(
            "attachment exceeds the {} MiB webmail upload limit",
            WEBMAIL_UPLOAD_MAX_BYTES / (1024 * 1024)
        ),
    )
}

/// `POST /api/v1/webmail/upload` — raw attachment bytes in, dovecrate blob
/// JSON (`{blobId, size, type}`) out. The browser's Content-Type is passed
/// through; the account is pinned to the signed-in mailbox. Cookie POSTs
/// are CSRF-checked by the global middleware (frontend sends
/// `X-CSRF-Token`); API-key/Bearer clients are exempt there as usual.
pub async fn webmail_upload(State(state): State<AppState>, req: Request) -> Response {
    let (parts, body) = req.into_parts();
    // Authenticate before buffering up to 25 MiB of body.
    let (mailbox, secret) = match attachment_context(&state, &parts.headers).await {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    if let Some(len) = parts
        .headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().parse::<usize>().ok())
    {
        if len > WEBMAIL_UPLOAD_MAX_BYTES {
            return attachment_too_large();
        }
    }
    let bytes = match axum::body::to_bytes(body, WEBMAIL_UPLOAD_MAX_BYTES).await {
        Ok(bytes) => bytes,
        Err(_) => return attachment_too_large(),
    };
    let content_type = parts
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("application/octet-stream")
        .to_string();

    let url = format!(
        "{}/jmap/upload/{}/",
        dovecrate_base(&state),
        encode_path_segment(&mailbox.username)
    );
    let request = attachment_client(&state)
        .post(&url)
        .bearer_auth(&secret)
        .header("X-Dovecrate-Account", &mailbox.username)
        .header(header::CONTENT_TYPE, content_type)
        .body(bytes.to_vec());
    match request.send().await {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.text().await.unwrap_or_default();
            if status == StatusCode::PAYLOAD_TOO_LARGE {
                return attachment_too_large();
            }
            if !status.is_success() {
                return json_error(
                    StatusCode::BAD_GATEWAY,
                    "upload_engine_error",
                    &format!(
                        "dovecrate upload returned HTTP {status}: {}",
                        text.chars().take(300).collect::<String>()
                    ),
                );
            }
            match serde_json::from_str::<Value>(&text) {
                // Pass dovecrate's success status through (JMAP upload: 201).
                Ok(json) if json.get("blobId").is_some() => (status, Json(json)).into_response(),
                _ => json_error(
                    StatusCode::BAD_GATEWAY,
                    "upload_engine_error",
                    "dovecrate upload returned an unexpected response (no blobId)",
                ),
            }
        }
        Err(e) => json_error(
            StatusCode::BAD_GATEWAY,
            "upload_engine_unreachable",
            &format!("dovecrate upload unreachable at {url}: {e}"),
        ),
    }
}

#[derive(serde::Deserialize)]
pub struct DownloadQuery {
    /// `?inline=1` renders image attachments in the reader (thumbnail /
    /// preview). Inline is honoured for `image/*` only; anything else is
    /// forced to download so an HTML attachment can never run on the
    /// panel origin.
    inline: Option<String>,
}

/// `GET /api/v1/webmail/download/{blob_id}/{name}` — stream one attachment
/// of the signed-in mailbox back from dovecrate. `blob_id` is the JMAP
/// blobId (`{message_id}:att-N` for received mail, or an uploaded blob).
pub async fn webmail_download(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath((blob_id, name)): AxumPath<(String, String)>,
    Query(query): Query<DownloadQuery>,
) -> Response {
    let (mailbox, secret) = match attachment_context(&state, &headers).await {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    if blob_id.is_empty() || blob_id.contains(['/', '\\']) || blob_id.chars().any(char::is_control)
    {
        return json_error(
            StatusCode::BAD_REQUEST,
            "bad_blob_id",
            "invalid attachment blobId",
        );
    }
    let filename = sanitize_filename(&name);
    let url = format!(
        "{}/jmap/download/{}/{}/{}",
        dovecrate_base(&state),
        encode_path_segment(&mailbox.username),
        encode_path_segment(&blob_id),
        encode_path_segment(&filename)
    );
    let request = attachment_client(&state)
        .get(&url)
        .bearer_auth(&secret)
        .header("X-Dovecrate-Account", &mailbox.username);
    let resp = match request.send().await {
        Ok(resp) => resp,
        Err(e) => {
            return json_error(
                StatusCode::BAD_GATEWAY,
                "download_engine_unreachable",
                &format!("dovecrate download unreachable at {url}: {e}"),
            )
        }
    };
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        if status == StatusCode::NOT_FOUND {
            return json_error(
                StatusCode::NOT_FOUND,
                "attachment_not_found",
                "attachment not found in this mailbox",
            );
        }
        return json_error(
            StatusCode::BAD_GATEWAY,
            "download_engine_error",
            &format!(
                "dovecrate download returned HTTP {status}: {}",
                text.chars().take(300).collect::<String>()
            ),
        );
    }
    let content_type = resp
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("application/octet-stream")
        .to_string();
    let content_length = resp.content_length();
    let want_inline = matches!(query.inline.as_deref(), Some("1") | Some("true"));
    let disposition_kind = if want_inline && content_type.to_ascii_lowercase().starts_with("image/")
    {
        "inline"
    } else {
        "attachment"
    };

    let mut builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, &content_type)
        .header(
            header::CONTENT_DISPOSITION,
            content_disposition(disposition_kind, &filename),
        )
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header(header::CONTENT_SECURITY_POLICY, "sandbox")
        .header(header::CACHE_CONTROL, "private, no-store");
    if let Some(len) = content_length {
        builder = builder.header(header::CONTENT_LENGTH, len);
    }
    match builder.body(Body::from_stream(resp.bytes_stream())) {
        Ok(resp) => resp,
        Err(_) => json_error(
            StatusCode::BAD_GATEWAY,
            "download_engine_error",
            "could not stream attachment from dovecrate",
        ),
    }
}
