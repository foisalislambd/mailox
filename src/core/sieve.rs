//! Sieve script rendering + validation for user filters and vacation.
//!
//! Mailox stores structured filter rules and vacation settings in its DB
//! (source of truth) and renders one combined script per mailbox, which is
//! pushed to dovecrate over ManageSieve (RFC 5804, see
//! [`crate::core::clients::managesieve`]). Rendering is deterministic:
//! filters sorted by `(priority, created_at)`, vacation last, so an
//! auto-reply never suppresses a filing rule that ran before it.

use chrono::{DateTime, Utc};

use crate::core::{
    error::{MailoxError, Result},
    models::{validate_email_address, CreateSieveFilter, SieveFilter, UpsertVacation},
};

pub const MATCH_FIELDS: [&str; 6] = ["from", "to", "cc", "subject", "header", "body"];
pub const MATCH_TYPES: [&str; 4] = ["contains", "is", "matches", "not_contains"];
pub const ACTION_TYPES: [&str; 5] = ["fileinto", "redirect", "discard", "reject", "keep"];

/// Escape a string for use inside a Sieve quoted string (RFC 5228 §2.4.2):
/// backslash and double-quote are escaped; control characters are rejected
/// by validation before rendering, but strip them here defensively.
fn quote(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            c if c.is_control() => {}
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Sieve `text:` multiline literal for the vacation body. Lines beginning
/// with `.` are dot-stuffed per RFC 5228 §2.4.2.1.
fn text_literal(value: &str) -> String {
    let mut out = String::from("text:\r\n");
    for line in value.replace("\r\n", "\n").split('\n') {
        if line.starts_with('.') {
            out.push('.');
        }
        out.push_str(line.trim_end_matches('\r'));
        out.push_str("\r\n");
    }
    out.push_str(".\r\n");
    out
}

fn check_no_controls(field: &str, value: &str, max: usize) -> Result<()> {
    if value
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\r' && c != '\t')
    {
        return Err(MailoxError::Validation(format!(
            "{field} must not contain control characters"
        )));
    }
    if value.len() > max {
        return Err(MailoxError::Validation(format!(
            "{field} is too long (max {max} bytes)"
        )));
    }
    Ok(())
}

/// Validate a filter create payload; returns the normalized copy to store.
pub fn validate_filter(input: &CreateSieveFilter) -> Result<CreateSieveFilter> {
    let mut f = input.clone();
    f.name = f.name.trim().to_string();
    if f.name.is_empty() {
        return Err(MailoxError::Validation(
            "filter name must not be empty".into(),
        ));
    }
    check_no_controls("filter name", &f.name, 200)?;
    f.match_field = f.match_field.trim().to_ascii_lowercase();
    if !MATCH_FIELDS.contains(&f.match_field.as_str()) {
        return Err(MailoxError::Validation(format!(
            "match_field must be one of {MATCH_FIELDS:?}"
        )));
    }
    f.match_type = f.match_type.trim().to_ascii_lowercase();
    if !MATCH_TYPES.contains(&f.match_type.as_str()) {
        return Err(MailoxError::Validation(format!(
            "match_type must be one of {MATCH_TYPES:?}"
        )));
    }
    if f.match_field == "header" {
        let header = f.match_header.as_deref().unwrap_or("").trim().to_string();
        if header.is_empty()
            || !header
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        {
            return Err(MailoxError::Validation(
                "match_header must be a valid header name when match_field is 'header'".into(),
            ));
        }
        f.match_header = Some(header);
    } else {
        f.match_header = None;
    }
    if f.match_value.trim().is_empty() {
        return Err(MailoxError::Validation(
            "match_value must not be empty".into(),
        ));
    }
    check_no_controls("match_value", &f.match_value, 1000)?;
    f.action_type = f.action_type.trim().to_ascii_lowercase();
    if !ACTION_TYPES.contains(&f.action_type.as_str()) {
        return Err(MailoxError::Validation(format!(
            "action_type must be one of {ACTION_TYPES:?}"
        )));
    }
    match f.action_type.as_str() {
        "fileinto" => {
            let folder = f.action_value.as_deref().unwrap_or("").trim().to_string();
            if folder.is_empty() {
                return Err(MailoxError::Validation(
                    "action_value (folder) is required for fileinto".into(),
                ));
            }
            check_no_controls("action_value", &folder, 255)?;
            f.action_value = Some(folder);
        }
        "redirect" => {
            let dest = f.action_value.as_deref().unwrap_or("").trim().to_string();
            f.action_value = Some(validate_email_address(&dest)?);
        }
        "reject" => {
            let reason = f.action_value.as_deref().unwrap_or("").trim().to_string();
            check_no_controls("action_value", &reason, 500)?;
            f.action_value = if reason.is_empty() {
                Some("Message rejected by recipient filter".to_string())
            } else {
                Some(reason)
            };
        }
        _ => f.action_value = None,
    }
    Ok(f)
}

/// Validate vacation settings.
pub fn validate_vacation(input: &UpsertVacation) -> Result<()> {
    if input.body.trim().is_empty() {
        return Err(MailoxError::Validation(
            "vacation body must not be empty".into(),
        ));
    }
    check_no_controls("vacation body", &input.body, 10_000)?;
    check_no_controls("vacation subject", &input.subject, 500)?;
    if !(1..=365).contains(&input.interval_days) {
        return Err(MailoxError::Validation(
            "interval_days must be between 1 and 365".into(),
        ));
    }
    if let (Some(start), Some(end)) = (input.start_at, input.end_at) {
        if end <= start {
            return Err(MailoxError::Validation(
                "vacation end_at must be after start_at".into(),
            ));
        }
    }
    Ok(())
}

fn render_filter(f: &SieveFilter) -> String {
    let (test, negated) = {
        let comparator = match f.match_type.as_str() {
            "is" => ":is",
            "matches" => ":matches",
            _ => ":contains",
        };
        let negated = f.match_type == "not_contains";
        let test = match f.match_field.as_str() {
            "from" => format!("address {comparator} \"From\" {}", quote(&f.match_value)),
            "to" => format!("address {comparator} \"To\" {}", quote(&f.match_value)),
            "cc" => format!("address {comparator} \"Cc\" {}", quote(&f.match_value)),
            "subject" => format!("header {comparator} \"Subject\" {}", quote(&f.match_value)),
            "header" => format!(
                "header {comparator} {} {}",
                quote(f.match_header.as_deref().unwrap_or("X-Mailox")),
                quote(&f.match_value)
            ),
            // body: RFC 5173
            _ => format!("body :text {comparator} {}", quote(&f.match_value)),
        };
        (test, negated)
    };
    let condition = if negated {
        format!("not ({test})")
    } else {
        test
    };
    let action = match f.action_type.as_str() {
        "fileinto" => format!(
            "fileinto {};",
            quote(f.action_value.as_deref().unwrap_or("INBOX"))
        ),
        "redirect" => format!(
            "redirect {};",
            quote(f.action_value.as_deref().unwrap_or(""))
        ),
        "discard" => "discard;".to_string(),
        "reject" => format!(
            "reject {};",
            quote(f.action_value.as_deref().unwrap_or("Message rejected"))
        ),
        _ => "keep;".to_string(),
    };
    let stop = if f.stop { "\n    stop;" } else { "" };
    format!(
        "# filter: {} (priority {})\nif {condition} {{\n    {action}{stop}\n}}\n",
        f.name.replace(['\n', '\r'], " "),
        f.priority
    )
}

/// Is the vacation window active at `now`?
pub fn vacation_in_window(
    start_at: Option<DateTime<Utc>>,
    end_at: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> bool {
    start_at.is_none_or(|s| s <= now) && end_at.is_none_or(|e| now < e)
}

/// Render the combined script. `vacation` is `(subject, body, interval_days)`
/// already window-checked by the caller; `forwarding` is
/// `(destinations, keep_copy)` for an active mailbox forwarding.
/// Forwarding renders as Sieve `redirect` (+ `keep` for keep-copy)
/// executed by dovecrate at LMTP time — not as an mxwire alias — so
/// it takes effect immediately on push, with no MTA config reload.
/// Empty input renders a valid keep-only script so SETACTIVE never
/// points at a missing script.
pub fn render_script(
    filters: &[SieveFilter],
    vacation: Option<(&str, &str, i32)>,
    forwarding: Option<(&[String], bool)>,
) -> String {
    let mut active: Vec<&SieveFilter> = filters.iter().filter(|f| f.active).collect();
    active.sort_by(|a, b| {
        a.priority
            .cmp(&b.priority)
            .then_with(|| a.created_at.cmp(&b.created_at))
    });
    let mut requires: Vec<&str> = Vec::new();
    if active.iter().any(|f| f.action_type == "fileinto") {
        requires.push("fileinto");
    }
    if active.iter().any(|f| f.action_type == "reject") {
        requires.push("reject");
    }
    if active.iter().any(|f| f.match_field == "body") {
        requires.push("body");
    }
    if vacation.is_some() {
        requires.push("vacation");
    }
    let mut out = String::from("# Managed by mailox; edits via ManageSieve will be overwritten.\n");
    if !requires.is_empty() {
        let list = requires
            .iter()
            .map(|r| quote(r))
            .collect::<Vec<_>>()
            .join(", ");
        out.push_str(&format!("require [{list}];\n\n"));
    }
    for f in &active {
        out.push_str(&render_filter(f));
        out.push('\n');
    }
    if let Some((destinations, keep_copy)) = forwarding {
        out.push_str("# mailbox forwarding\n");
        for dest in destinations {
            out.push_str(&format!("redirect {};\n", quote(dest)));
        }
        if keep_copy {
            out.push_str("keep;\n");
        }
    }
    if let Some((subject, body, interval_days)) = vacation {
        out.push_str("# vacation / auto-reply\n");
        out.push_str(&format!("vacation :days {} ", interval_days.max(1)));
        if !subject.trim().is_empty() {
            out.push_str(&format!(":subject {} ", quote(subject.trim())));
        }
        out.push_str(&text_literal(body.trim()));
        out.push_str(";\n");
    }
    if active.is_empty() && vacation.is_none() && forwarding.is_none() {
        out.push_str("keep;\n");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn filter(action: &str, value: Option<&str>) -> SieveFilter {
        SieveFilter {
            id: Uuid::new_v4(),
            mailbox_username: "a@example.com".into(),
            name: "news".into(),
            priority: 10,
            active: true,
            match_field: "from".into(),
            match_header: None,
            match_type: "contains".into(),
            match_value: "news@".into(),
            action_type: action.into(),
            action_value: value.map(str::to_string),
            stop: true,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    #[test]
    fn renders_fileinto_and_vacation() {
        let script = render_script(
            &[filter("fileinto", Some("News"))],
            Some(("Away", "Back Monday.\n.Line", 3)),
            None,
        );
        assert!(script.contains("require [\"fileinto\", \"vacation\"];"));
        assert!(script.contains("address :contains \"From\" \"news@\""));
        assert!(script.contains("fileinto \"News\";"));
        assert!(script.contains("vacation :days 3 :subject \"Away\" text:"));
        assert!(script.contains("\r\n..Line\r\n"));
    }

    #[test]
    fn empty_script_keeps_and_escaping_works() {
        assert!(render_script(&[], None, None).contains("keep;"));
        let mut f = filter("discard", None);
        f.match_value = "a\"b\\c".into();
        assert!(render_script(&[f], None, None).contains("\"a\\\"b\\\\c\""));
    }

    #[test]
    fn validation_rejects_bad_redirect_and_header() {
        let mut input = CreateSieveFilter {
            name: "x".into(),
            priority: 1,
            active: true,
            match_field: "header".into(),
            match_header: Some("Bad Header".into()),
            match_type: "contains".into(),
            match_value: "v".into(),
            action_type: "redirect".into(),
            action_value: Some("not-an-address".into()),
            stop: true,
        };
        assert!(validate_filter(&input).is_err());
        input.match_header = Some("X-Campaign".into());
        assert!(validate_filter(&input).is_err());
        input.action_value = Some("ok@example.org".into());
        assert!(validate_filter(&input).is_ok());
    }

    #[test]
    fn renders_forwarding_redirect_with_and_without_keep_copy() {
        let dests = vec!["a@remote.test".to_string(), "b@remote.test".to_string()];
        let script = render_script(&[], None, Some((&dests, true)));
        assert!(script.contains("redirect \"a@remote.test\";"), "{script}");
        assert!(script.contains("redirect \"b@remote.test\";"), "{script}");
        assert!(script.contains("keep;"), "{script}");
        let script = render_script(&[], None, Some((&dests, false)));
        assert!(script.contains("redirect \"a@remote.test\";"), "{script}");
        assert!(!script.contains("keep;"), "{script}");
    }
}
