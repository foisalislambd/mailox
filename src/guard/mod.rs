//! Brute-force protection, IP banlist, and sliding-window rate limiting
//! (replaces `netfilter-mailcow`).

pub mod cidr;
#[allow(clippy::module_inception)]
pub mod guard;
pub mod store;

pub use guard::{BruteForceGuard, GuardDecision, RateLimitStatus};
pub use store::{GuardStore, InMemoryGuardStore, RedisGuardStore};
