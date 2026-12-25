//! Email client autodiscovery payload generators for:
//! - Microsoft Outlook (`/autodiscover/autodiscover.xml`)
//! - Mozilla Thunderbird (`/.well-known/autoconfig/mail/config-v1.1.xml`)
//! - Apple iOS / macOS (`.mobileconfig` XML plist)

use serde::{Deserialize, Serialize};

/// Connection settings advertised to email & groupware clients.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AutodiscoverConfig {
    pub hostname: String,
    pub display_name: String,
    pub imap_port: u16,
    pub smtp_port: u16,
    pub pop3_port: u16,
    pub dav_url: String,
}

impl AutodiscoverConfig {
    /// Build from the real server hostname/display name. The DAV URL is
    /// derived from the hostname — never the `mail.example.com` default
    /// (that placeholder leaked into `/.well-known/caldav` redirects).
    pub fn from_server(hostname: &str, display_name: &str) -> Self {
        Self {
            hostname: hostname.to_string(),
            display_name: resolve_display_name(display_name, hostname),
            dav_url: format!("https://{hostname}/dav"),
            ..Self::default()
        }
    }
}

/// Mail domain for a server hostname: `mail.tufily.com` -> `tufily.com`.
/// Other hostnames are returned unchanged.
pub fn mail_domain_from_hostname(hostname: &str) -> String {
    let host = hostname
        .trim()
        .trim_end_matches('.')
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    match host.strip_prefix("mail.") {
        Some(domain) if domain.contains('.') => domain.to_string(),
        _ => host,
    }
}

/// Placeholder display names shipped in example configs must never reach
/// clients; derive a real one from the mail domain instead.
pub fn resolve_display_name(display_name: &str, hostname: &str) -> String {
    let name = display_name.trim();
    let placeholder = name.is_empty()
        || name.eq_ignore_ascii_case("example mailox server")
        || name.eq_ignore_ascii_case("example mail server");
    if placeholder {
        format!("{} Mail", mail_domain_from_hostname(hostname))
    } else {
        name.to_string()
    }
}

impl Default for AutodiscoverConfig {
    fn default() -> Self {
        Self {
            hostname: "mail.example.com".to_string(),
            display_name: "Mailox Mail".to_string(),
            imap_port: 993,
            smtp_port: 465,
            pop3_port: 995,
            dav_url: "https://mail.example.com/dav".to_string(),
        }
    }
}

/// Escape XML special characters to prevent XML injection.
pub fn escape_xml(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

/// Extract `<EMailAddress>...</EMailAddress>` from an Outlook Autodiscover POST body.
pub fn extract_outlook_email(request_xml: &str) -> Option<String> {
    let lower = request_xml.to_ascii_lowercase();
    let start_tag = "<emailaddress>";
    let end_tag = "</emailaddress>";
    let start = lower.find(start_tag)? + start_tag.len();
    let end = lower[start..].find(end_tag)? + start;
    let email = request_xml[start..end].trim();
    if email.is_empty() {
        None
    } else {
        Some(email.to_string())
    }
}

/// Generate Microsoft Outlook Autodiscover XML (`/autodiscover/autodiscover.xml`).
pub fn outlook_autodiscover_xml(email: &str, cfg: &AutodiscoverConfig) -> String {
    let email = escape_xml(email);
    let host = escape_xml(&cfg.hostname);
    let display = escape_xml(&cfg.display_name);
    format!(
        r#"<?xml version="1.0" encoding="utf-8"?>
<Autodiscover xmlns="http://schemas.microsoft.com/exchange/autodiscover/responseschema/2006">
  <Response xmlns="http://schemas.microsoft.com/exchange/autodiscover/outlook/responseschema/2006a">
    <User>
      <DisplayName>{display}</DisplayName>
    </User>
    <Account>
      <AccountType>email</AccountType>
      <Action>settings</Action>
      <Protocol>
        <Type>IMAP</Type>
        <Server>{host}</Server>
        <Port>{imap_port}</Port>
        <DomainRequired>off</DomainRequired>
        <LoginName>{email}</LoginName>
        <SPA>off</SPA>
        <SSL>on</SSL>
        <AuthRequired>on</AuthRequired>
      </Protocol>
      <Protocol>
        <Type>SMTP</Type>
        <Server>{host}</Server>
        <Port>{smtp_port}</Port>
        <DomainRequired>off</DomainRequired>
        <LoginName>{email}</LoginName>
        <SPA>off</SPA>
        <SSL>on</SSL>
        <AuthRequired>on</AuthRequired>
      </Protocol>
    </Account>
  </Response>
</Autodiscover>"#,
        imap_port = cfg.imap_port,
        smtp_port = cfg.smtp_port,
    )
}

/// Generate Mozilla Thunderbird Autoconfig XML (`/.well-known/autoconfig/mail/config-v1.1.xml`).
pub fn thunderbird_autoconfig_xml(domain: &str, cfg: &AutodiscoverConfig) -> String {
    let domain = escape_xml(domain);
    let host = escape_xml(&cfg.hostname);
    let display = escape_xml(&cfg.display_name);
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<clientConfig version="1.1">
  <emailProvider id="{domain}">
    <domain>{domain}</domain>
    <displayName>{display}</displayName>
    <displayShortName>{display}</displayShortName>
    <incomingServer type="imap">
      <hostname>{host}</hostname>
      <port>{imap_port}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>
    <incomingServer type="pop3">
      <hostname>{host}</hostname>
      <port>{pop3_port}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </incomingServer>
    <outgoingServer type="smtp">
      <hostname>{host}</hostname>
      <port>{smtp_port}</port>
      <socketType>SSL</socketType>
      <authentication>password-cleartext</authentication>
      <username>%EMAILADDRESS%</username>
    </outgoingServer>
    <calendar type="caldav">
      <username>%EMAILADDRESS%</username>
      <url>https://{host}/dav/calendars/%EMAILADDRESS%/</url>
    </calendar>
    <addressBook type="carddav">
      <username>%EMAILADDRESS%</username>
      <url>https://{host}/dav/addressbooks/%EMAILADDRESS%/</url>
    </addressBook>
  </emailProvider>
</clientConfig>"#,
        imap_port = cfg.imap_port,
        pop3_port = cfg.pop3_port,
        smtp_port = cfg.smtp_port,
    )
}

/// Generate an Apple iOS/macOS `.mobileconfig` profile for Mail + CalDAV/CardDAV.
pub fn apple_mobileconfig(email: &str, display_name: &str, cfg: &AutodiscoverConfig) -> String {
    let email_esc = escape_xml(email);
    let name_esc = escape_xml(display_name);
    let host_esc = escape_xml(&cfg.hostname);
    let org_esc = escape_xml(&cfg.display_name);
    let ident_base = escape_xml(&format!("org.mailox.profile.{}", cfg.hostname));
    format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>PayloadContent</key>
  <array>
    <dict>
      <key>EmailAccountDescription</key>
      <string>{org_esc}</string>
      <key>EmailAccountName</key>
      <string>{name_esc}</string>
      <key>EmailAccountType</key>
      <string>EmailTypeIMAP</string>
      <key>EmailAddress</key>
      <string>{email_esc}</string>
      <key>IncomingMailServerAuthentication</key>
      <string>EmailAuthPassword</string>
      <key>IncomingMailServerHostName</key>
      <string>{host_esc}</string>
      <key>IncomingMailServerPortNumber</key>
      <integer>{imap_port}</integer>
      <key>IncomingMailServerUseSSL</key>
      <true/>
      <key>IncomingMailServerUsername</key>
      <string>{email_esc}</string>
      <key>OutgoingMailServerAuthentication</key>
      <string>EmailAuthPassword</string>
      <key>OutgoingMailServerHostName</key>
      <string>{host_esc}</string>
      <key>OutgoingMailServerPortNumber</key>
      <integer>{smtp_port}</integer>
      <key>OutgoingMailServerUseSSL</key>
      <true/>
      <key>OutgoingMailServerUsername</key>
      <string>{email_esc}</string>
      <key>PayloadIdentifier</key>
      <string>{ident_base}.mail</string>
      <key>PayloadType</key>
      <string>com.apple.mail.managed</string>
      <key>PayloadUUID</key>
      <string>00000000-0000-4000-8000-000000000001</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
    <dict>
      <key>CalDAVAccountDescription</key>
      <string>{org_esc} Calendar</string>
      <key>CalDAVHostName</key>
      <string>{host_esc}</string>
      <key>CalDAVPort</key>
      <integer>443</integer>
      <key>CalDAVPrincipalURL</key>
      <string>/dav/principals/{email_esc}/</string>
      <key>CalDAVUseSSL</key>
      <true/>
      <key>CalDAVUsername</key>
      <string>{email_esc}</string>
      <key>PayloadIdentifier</key>
      <string>{ident_base}.caldav</string>
      <key>PayloadType</key>
      <string>com.apple.caldav.account</string>
      <key>PayloadUUID</key>
      <string>00000000-0000-4000-8000-000000000002</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
    <dict>
      <key>CardDAVAccountDescription</key>
      <string>{org_esc} Contacts</string>
      <key>CardDAVHostName</key>
      <string>{host_esc}</string>
      <key>CardDAVPort</key>
      <integer>443</integer>
      <key>CardDAVPrincipalURL</key>
      <string>/dav/principals/{email_esc}/</string>
      <key>CardDAVUseSSL</key>
      <true/>
      <key>CardDAVUsername</key>
      <string>{email_esc}</string>
      <key>PayloadIdentifier</key>
      <string>{ident_base}.carddav</string>
      <key>PayloadType</key>
      <string>com.apple.carddav.account</string>
      <key>PayloadUUID</key>
      <string>00000000-0000-4000-8000-000000000003</string>
      <key>PayloadVersion</key>
      <integer>1</integer>
    </dict>
  </array>
  <key>PayloadDisplayName</key>
  <string>{org_esc} ({email_esc})</string>
  <key>PayloadIdentifier</key>
  <string>{ident_base}</string>
  <key>PayloadOrganization</key>
  <string>{org_esc}</string>
  <key>PayloadType</key>
  <string>Configuration</string>
  <key>PayloadUUID</key>
  <string>00000000-0000-4000-8000-000000000000</string>
  <key>PayloadVersion</key>
  <integer>1</integer>
</dict>
</plist>"#,
        imap_port = cfg.imap_port,
        smtp_port = cfg.smtp_port,
    )
}

/// Extract the target mail domain from an `mta-sts.<domain>` HTTP `Host` header (RFC 8461).
pub fn extract_mta_sts_domain(host_header: &str) -> Option<String> {
    let host_no_port = host_header
        .trim()
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let domain = host_no_port.strip_prefix("mta-sts.")?;
    if domain.is_empty() || !domain.contains('.') {
        return None;
    }
    Some(domain.to_string())
}

/// Render an RFC 8461 `/.well-known/mta-sts.txt` policy body.
pub fn mta_sts_policy_txt(mode: &str, mx_hosts: &[String], max_age: u64) -> String {
    use std::fmt::Write as _;
    let clean_mode = match mode.trim().to_ascii_lowercase().as_str() {
        "enforce" => "enforce",
        "none" => "none",
        _ => "testing",
    };
    let mut out = format!("version: STSv1\r\nmode: {clean_mode}\r\n");
    for mx in mx_hosts {
        let trimmed = mx.trim();
        if !trimmed.is_empty() {
            let _ = write!(out, "mx: {trimmed}\r\n");
        }
    }
    let _ = write!(out, "max_age: {max_age}\r\n");
    out
}

/// Extract the mail domain from a service subdomain Host header, e.g.
/// `autoconfig.example.com` / `autodiscover.example.com` / `mta-sts.example.com`.
pub fn extract_service_domain(host_header: &str, service: &str) -> Option<String> {
    let host_no_port = host_header
        .trim()
        .split(':')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    let domain = host_no_port.strip_prefix(&format!("{service}."))?;
    if domain.is_empty() || !domain.contains('.') {
        return None;
    }
    Some(domain.to_string())
}

/// Outlook "modern" autodiscover JSON (`/autodiscover/autodiscover.json`):
/// tells Outlook where the XML autodiscover endpoint lives.
pub fn outlook_autodiscover_json(email: &str, cfg: &AutodiscoverConfig) -> String {
    let domain = email.rsplit_once('@').map_or("", |(_, d)| d);
    serde_json::json!({
        "Protocol": "AutodiscoverV1",
        "Url": format!("https://autodiscover.{domain}/autodiscover/autodiscover.xml"),
        "Email": email,
        "Server": cfg.hostname,
    })
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn outlook_xml_and_email_extraction() {
        let req = "<Autodiscover><Request><EMailAddress>alice@example.com</EMailAddress></Request></Autodiscover>";
        let email = extract_outlook_email(req).expect("email extracted");
        assert_eq!(email, "alice@example.com");

        let xml = outlook_autodiscover_xml(&email, &AutodiscoverConfig::default());
        assert!(xml.contains("<Type>IMAP</Type>"));
        assert!(xml.contains("<Port>993</Port>"));
        assert!(xml.contains("<LoginName>alice@example.com</LoginName>"));
    }

    #[test]
    fn thunderbird_autoconfig_contains_imap_and_smtp() {
        let xml = thunderbird_autoconfig_xml("foisal.org", &AutodiscoverConfig::default());
        assert!(xml.contains(r#"<emailProvider id="foisal.org">"#));
        assert!(xml.contains("<socketType>SSL</socketType>"));
    }

    #[test]
    fn from_server_derives_domain_display_and_dav_url() {
        let cfg = AutodiscoverConfig::from_server("mail.tufily.com", "Example Mailox Server");
        assert_eq!(cfg.hostname, "mail.tufily.com");
        assert_eq!(cfg.display_name, "tufily.com Mail");
        assert_eq!(cfg.dav_url, "https://mail.tufily.com/dav");
        assert_eq!(mail_domain_from_hostname("mail.tufily.com"), "tufily.com");
        assert_eq!(mail_domain_from_hostname("mx.other.org"), "mx.other.org");
        assert_eq!(
            resolve_display_name("Tufily Mail", "mail.tufily.com"),
            "Tufily Mail"
        );
        let xml = thunderbird_autoconfig_xml(&mail_domain_from_hostname(&cfg.hostname), &cfg);
        assert!(xml.contains("<domain>tufily.com</domain>"));
        assert!(xml.contains("<displayName>tufily.com Mail</displayName>"));
        assert!(xml.contains("<hostname>mail.tufily.com</hostname>"));
        assert!(!xml.contains("example"));
    }

    #[test]
    fn apple_mobileconfig_escapes_special_chars() {
        let plist = apple_mobileconfig(
            "alice@example.com",
            "Alice & <Bob>",
            &AutodiscoverConfig::default(),
        );
        assert!(plist.contains("Alice &amp; &lt;Bob&gt;"));
        assert!(plist.contains("com.apple.mail.managed"));
    }

    #[test]
    fn mta_sts_policy_renders_rfc8461_format() {
        assert_eq!(
            extract_mta_sts_domain("mta-sts.Example.COM:443").as_deref(),
            Some("example.com")
        );
        assert!(extract_mta_sts_domain("mail.example.com").is_none());

        let policy = mta_sts_policy_txt(
            "enforce",
            &["mail.example.com".into(), "*.mx.example.com".into()],
            604_800,
        );
        assert!(policy.starts_with("version: STSv1\r\nmode: enforce\r\n"));
        assert!(policy.contains("mx: mail.example.com\r\n"));
        assert!(policy.contains("mx: *.mx.example.com\r\n"));
        assert!(policy.contains("max_age: 604800\r\n"));
    }
}
