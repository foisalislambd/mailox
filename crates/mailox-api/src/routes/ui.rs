use axum::{extract::State, response::Html};

use crate::state::AppState;

pub async fn landing(State(state): State<AppState>) -> Html<String> {
    let host = &state.config.server.hostname;
    let name = &state.config.server.display_name;
    Html(format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>{name}</title>
  <style>
    body {{ font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; margin: 0; }}
    .card {{ background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 2rem 2.5rem; max-width: 480px; text-align: center; }}
    h1 {{ margin: 0 0 .5rem; font-size: 1.75rem; color: #f8fafc; }}
    p {{ color: #94a3b8; margin: 0 0 1.5rem; }}
    .links {{ display: flex; gap: 1rem; justify-content: center; flex-wrap: wrap; }}
    a {{ text-decoration: none; padding: .65rem 1.25rem; border-radius: 8px; font-weight: 600; }}
    .primary {{ background: #38bdf8; color: #0f172a; }}
    .secondary {{ background: #334155; color: #f8fafc; }}
  </style>
</head>
<body>
  <div class="card">
    <h1>{name}</h1>
    <p>Rust-native mail suite running on <strong>{host}</strong> (powered by mxwire, dovecrate, mxshield &amp; davbay).</p>
    <div class="links">
      <a class="primary" href="/admin">Admin Dashboard</a>
      <a class="secondary" href="/webmail">Webmail</a>
      <a class="secondary" href="/api/v1/health">System Health</a>
    </div>
  </div>
</body>
</html>"#
    ))
}

pub async fn admin_dashboard(State(state): State<AppState>) -> Html<String> {
    let host = &state.config.server.hostname;
    Html(format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mailox Admin — {host}</title>
  <style>
    body {{ font-family: system-ui, sans-serif; background: #0b1120; color: #e2e8f0; margin: 0; padding: 2rem; }}
    header {{ display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1e293b; padding-bottom: 1rem; margin-bottom: 2rem; }}
    .grid {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 1rem; }}
    .panel {{ background: #111827; border: 1px solid #1f2937; border-radius: 10px; padding: 1.25rem; }}
    code {{ background: #1e293b; padding: .15rem .4rem; border-radius: 4px; font-size: .85rem; }}
    a {{ color: #38bdf8; }}
  </style>
</head>
<body>
  <header>
    <div><strong>Mailox Admin Console</strong> · {host}</div>
    <nav><a href="/webmail">Webmail</a> · <a href="/metrics">Prometheus Metrics</a></nav>
  </header>
  <section class="grid">
    <div class="panel"><h3>Domains</h3><p>Manage hosted domains via <code>/api/v1/domains</code></p></div>
    <div class="panel"><h3>Mailboxes &amp; Aliases</h3><p>Provision mailboxes via <code>/api/v1/mailboxes</code> &amp; <code>/api/v1/aliases</code></p></div>
    <div class="panel"><h3>DKIM Keys</h3><p>Generate Ed25519 keys via <code>/api/v1/dkim/:domain/generate</code></p></div>
    <div class="panel"><h3>Quarantine &amp; Bans</h3><p>Review spam via <code>/api/v1/quarantine</code> and IP bans via <code>/api/v1/bans</code></p></div>
  </section>
</body>
</html>"#
    ))
}

pub async fn webmail_ui(State(state): State<AppState>) -> Html<String> {
    let host = &state.config.server.hostname;
    Html(format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Mailox Webmail — {host}</title>
  <style>
    body {{ font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; display: grid; place-items: center; min-height: 100vh; }}
    .box {{ background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 2rem; width: 100%; max-width: 380px; }}
    input {{ width: 100%; box-sizing: border-box; padding: .65rem; margin: .4rem 0 1rem; border-radius: 6px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; }}
    button {{ width: 100%; padding: .7rem; border: 0; border-radius: 6px; background: #38bdf8; color: #0f172a; font-weight: 700; cursor: pointer; }}
    small {{ color: #94a3b8; display: block; margin-top: 1rem; text-align: center; }}
  </style>
</head>
<body>
  <div class="box">
    <h2>Mailox Webmail</h2>
    <p style="color:#94a3b8;margin-top:0;">Sign in to your {host} mailbox (JMAP / IMAP via dovecrate).</p>
    <form method="post" action="/webmail">
      <label>Email</label>
      <input type="email" name="email" placeholder="you@{host}" required />
      <label>Password</label>
      <input type="password" name="password" required />
      <button type="submit">Sign In</button>
    </form>
    <small>CalDAV &amp; CardDAV powered by davbay · Auto-setup via <a style="color:#38bdf8" href="/mobileconfig">.mobileconfig</a></small>
  </div>
</body>
</html>"#
    ))
}
