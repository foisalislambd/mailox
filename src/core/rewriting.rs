//! Address rewriting engine: sender/recipient BCC maps, recipient maps, and canonical rules.

use serde::{Deserialize, Serialize};

use crate::core::models::{BccMap, BccType, RecipientMap};

/// Result of evaluating address rewriting and BCC rules for an envelope.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RewriteEvaluation {
    pub original_sender: String,
    pub rewritten_sender: String,
    pub original_recipients: Vec<String>,
    pub rewritten_recipients: Vec<String>,
    pub added_bcc: Vec<String>,
}

/// Evaluate recipient maps and sender/recipient BCC maps against an SMTP envelope.
pub fn evaluate_rewrites(
    sender: &str,
    recipients: &[String],
    bcc_maps: &[BccMap],
    recipient_maps: &[RecipientMap],
) -> RewriteEvaluation {
    let norm_sender = sender.trim().to_ascii_lowercase();
    let rewritten_sender = apply_recipient_map(&norm_sender, recipient_maps);

    let mut rewritten_recipients = Vec::with_capacity(recipients.len());
    for rcpt in recipients {
        let norm = rcpt.trim().to_ascii_lowercase();
        let mapped = apply_recipient_map(&norm, recipient_maps);
        if !rewritten_recipients.contains(&mapped) {
            rewritten_recipients.push(mapped);
        }
    }

    let mut added_bcc = Vec::new();
    for map in bcc_maps.iter().filter(|m| m.active) {
        let matched = match map.bcc_type {
            BccType::Sender => matches_address_pattern(&norm_sender, &map.local_dest),
            BccType::Recipient => rewritten_recipients
                .iter()
                .any(|r| matches_address_pattern(r, &map.local_dest)),
        };
        if matched {
            let bcc = map.bcc_dest.trim().to_ascii_lowercase();
            if !bcc.is_empty() && !added_bcc.contains(&bcc) {
                added_bcc.push(bcc);
            }
        }
    }

    RewriteEvaluation {
        original_sender: norm_sender,
        rewritten_sender,
        original_recipients: recipients
            .iter()
            .map(|r| r.trim().to_ascii_lowercase())
            .collect(),
        rewritten_recipients,
        added_bcc,
    }
}

fn apply_recipient_map(addr: &str, maps: &[RecipientMap]) -> String {
    for map in maps.iter().filter(|m| m.active) {
        if matches_address_pattern(addr, &map.source_pattern) {
            return map.target_address.trim().to_ascii_lowercase();
        }
    }
    addr.to_string()
}

/// Match an email address against an exact address or `@domain` wildcard pattern.
pub fn matches_address_pattern(addr: &str, pattern: &str) -> bool {
    let a = addr.trim().to_ascii_lowercase();
    let p = pattern.trim().to_ascii_lowercase();
    if p == a {
        return true;
    }
    if let Some(domain_pat) = p.strip_prefix('@') {
        if let Some((_, domain)) = a.split_once('@') {
            return domain == domain_pat;
        }
    }
    false
}

#[cfg(test)]
mod tests {
    use chrono::Utc;
    use uuid::Uuid;

    use super::*;

    #[test]
    fn rewriting_applies_recipient_maps_and_bcc_rules() {
        let bcc = vec![
            BccMap {
                id: Uuid::new_v4(),
                local_dest: "@example.com".into(),
                bcc_dest: "archive@example.com".into(),
                domain: "example.com".into(),
                bcc_type: BccType::Sender,
                active: true,
                created_at: Utc::now(),
            },
            BccMap {
                id: Uuid::new_v4(),
                local_dest: "vip@corp.test".into(),
                bcc_dest: "compliance@example.com".into(),
                domain: "corp.test".into(),
                bcc_type: BccType::Recipient,
                active: true,
                created_at: Utc::now(),
            },
        ];
        let rcpt_maps = vec![RecipientMap {
            id: Uuid::new_v4(),
            source_pattern: "sales@example.com".into(),
            target_address: "vip@corp.test".into(),
            active: true,
            created_at: Utc::now(),
        }];

        let res = evaluate_rewrites(
            "alice@example.com",
            &["sales@example.com".into()],
            &bcc,
            &rcpt_maps,
        );
        assert_eq!(res.rewritten_recipients, vec!["vip@corp.test"]);
        assert_eq!(
            res.added_bcc,
            vec!["archive@example.com", "compliance@example.com"]
        );
    }
}
