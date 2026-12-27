//! Fail2ban firewall (nftables) desired state.
//!
//! mailox itself never touches the host firewall: it runs unprivileged
//! in a container. Instead it publishes the *desired* ban state over
//! the admin API (`GET /api/v1/bans/firewall`), and the host agent
//! (`deploy/mailox-fail2ban-agent.py`, run by systemd on the host)
//! renders it into its own nftables table. The renderer lives here so
//! the panel, the agent, and the tests all agree on one format; the
//! agent re-validates every line before applying it.
//!
//! Safety properties:
//! - Disabled by default (`guard.firewall_enabled = false`): the
//!   desired state is empty and the agent removes its table.
//! - Whitelisted, loopback, and unspecified addresses are never
//!   emitted, even if a ban row exists for them.
//! - Only the configured mail ports are dropped, only for banned
//!   source IPs, with per-element timeouts matching ban expiry — a
//!   dead agent cannot leave permanent bans behind.
//! - The agent owns exactly one table (`inet <guard.firewall_table>`)
//!   and never flushes or edits any other table.

use std::net::IpAddr;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

use crate::core::{config::GuardConfig, models::BanEntry};
use crate::guard::cidr::CidrNet;

/// One banned address as published to the firewall agent.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FirewallBan {
    pub ip: IpAddr,
    pub service: String,
    pub expires_at: DateTime<Utc>,
    /// Seconds until expiry at render time (nft element timeout).
    pub timeout_secs: u64,
}

/// Desired firewall state returned by `GET /api/v1/bans/firewall`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FirewallDesiredState {
    pub enabled: bool,
    /// nftables table name (family is always `inet`).
    pub table: String,
    /// Destination TCP ports dropped for banned sources.
    pub ports: Vec<u16>,
    pub bans: Vec<FirewallBan>,
    /// Bans withheld from the firewall (whitelisted/loopback), counted
    /// so the panel can explain a ban that has no firewall effect.
    pub withheld: usize,
    pub generated_at: DateTime<Utc>,
}

/// Build the desired state from the guard config and active bans.
/// Expired bans and whitelisted/loopback addresses are withheld.
pub fn desired_state(
    cfg: &GuardConfig,
    bans: &[BanEntry],
    now: DateTime<Utc>,
) -> FirewallDesiredState {
    let whitelist: Vec<CidrNet> = cfg
        .whitelist_cidrs
        .iter()
        .filter_map(|c| CidrNet::parse(c).ok())
        .collect();
    let mut out: Vec<FirewallBan> = Vec::new();
    let mut withheld = 0usize;
    if cfg.firewall_enabled {
        for ban in bans {
            let remaining = (ban.expires_at - now).num_seconds();
            if remaining <= 0
                || ban.ip.is_loopback()
                || ban.ip.is_unspecified()
                || whitelist.iter().any(|net| net.contains(ban.ip))
            {
                withheld += 1;
                continue;
            }
            // One element per IP: keep the longest remaining timeout.
            if let Some(existing) = out.iter_mut().find(|b| b.ip == ban.ip) {
                if (remaining as u64) > existing.timeout_secs {
                    existing.timeout_secs = remaining as u64;
                    existing.expires_at = ban.expires_at;
                    existing.service.clone_from(&ban.service);
                }
                continue;
            }
            out.push(FirewallBan {
                ip: ban.ip,
                service: ban.service.clone(),
                expires_at: ban.expires_at,
                timeout_secs: remaining as u64,
            });
        }
        out.sort_by_key(|b| b.ip);
    }
    FirewallDesiredState {
        enabled: cfg.firewall_enabled,
        table: cfg.firewall_table.clone(),
        ports: cfg.firewall_ports.clone(),
        bans: out,
        withheld,
        generated_at: now,
    }
}

/// Render the nftables script the host agent applies with `nft -f`.
/// The script atomically replaces only mailox's own table. When
/// disabled it deletes that table (and nothing else).
pub fn render_nft_script(state: &FirewallDesiredState) -> String {
    let table = &state.table;
    if !state.enabled {
        return format!(
            "# mailox fail2ban: firewall bans disabled; removing own table only\n\
             delete table inet {table}\n"
        );
    }
    let ports = state
        .ports
        .iter()
        .map(u16::to_string)
        .collect::<Vec<_>>()
        .join(", ");
    let v4: Vec<String> = state
        .bans
        .iter()
        .filter(|b| b.ip.is_ipv4())
        .map(|b| format!("{} timeout {}s", b.ip, b.timeout_secs.max(1)))
        .collect();
    let v6: Vec<String> = state
        .bans
        .iter()
        .filter(|b| b.ip.is_ipv6())
        .map(|b| format!("{} timeout {}s", b.ip, b.timeout_secs.max(1)))
        .collect();
    let mut script = String::new();
    script.push_str("# mailox fail2ban desired state; applied by mailox-fail2ban-agent\n");
    script.push_str(&format!("table inet {table} {{\n"));
    script.push_str("    set banned4 {\n        type ipv4_addr\n        flags timeout\n");
    if !v4.is_empty() {
        script.push_str(&format!("        elements = {{ {} }}\n", v4.join(", ")));
    }
    script.push_str("    }\n");
    script.push_str("    set banned6 {\n        type ipv6_addr\n        flags timeout\n");
    if !v6.is_empty() {
        script.push_str(&format!("        elements = {{ {} }}\n", v6.join(", ")));
    }
    script.push_str("    }\n");
    script.push_str("    chain input {\n");
    script.push_str("        type filter hook input priority -10; policy accept;\n");
    script.push_str(&format!(
        "        ip saddr @banned4 tcp dport {{ {ports} }} drop\n"
    ));
    script.push_str(&format!(
        "        ip6 saddr @banned6 tcp dport {{ {ports} }} drop\n"
    ));
    script.push_str("    }\n}\n");
    script
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    fn ban(ip: &str, secs: i64) -> BanEntry {
        let now = Utc::now();
        BanEntry {
            ip: ip.parse().expect("ip"),
            reason: "test".into(),
            service: "smtp".into(),
            banned_at: now,
            expires_at: now + Duration::seconds(secs),
        }
    }

    #[test]
    fn disabled_by_default_publishes_no_bans() {
        let cfg = GuardConfig::default();
        assert!(!cfg.firewall_enabled);
        let state = desired_state(&cfg, &[ban("203.0.113.7", 3600)], Utc::now());
        assert!(!state.enabled);
        assert_eq!(state.bans.len(), 0);
        let script = render_nft_script(&state);
        assert_eq!(
            script.lines().last().expect("line"),
            "delete table inet mailox"
        );
    }

    #[test]
    fn whitelist_loopback_and_expired_are_withheld() {
        let cfg = GuardConfig {
            firewall_enabled: true,
            whitelist_cidrs: vec!["198.51.100.0/24".into()],
            ..GuardConfig::default()
        };
        let bans = vec![
            ban("203.0.113.7", 3600),
            ban("198.51.100.9", 3600), // whitelisted
            ban("127.0.0.1", 3600),    // loopback
            ban("203.0.113.8", -5),    // expired
            ban("2001:db8::5", 600),
        ];
        let state = desired_state(&cfg, &bans, Utc::now());
        assert_eq!(state.bans.len(), 2);
        assert_eq!(state.withheld, 3);
        let script = render_nft_script(&state);
        assert!(script.contains("table inet mailox {"));
        assert!(script.contains("203.0.113.7 timeout"));
        assert!(script.contains("2001:db8::5 timeout"));
        assert!(!script.contains("198.51.100.9"));
        assert!(script.contains("tcp dport { 25, 465, 587, 143, 993, 995, 4190 } drop"));
        // Never touches other tables/chains.
        assert!(!script.contains("flush"));
        assert!(!script.contains("policy drop"));
    }

    #[test]
    fn duplicate_ip_keeps_longest_timeout() {
        let cfg = GuardConfig {
            firewall_enabled: true,
            ..GuardConfig::default()
        };
        let bans = vec![ban("203.0.113.7", 60), ban("203.0.113.7", 3600)];
        let state = desired_state(&cfg, &bans, Utc::now());
        assert_eq!(state.bans.len(), 1);
        assert!(state.bans[0].timeout_secs > 3500);
    }
}
