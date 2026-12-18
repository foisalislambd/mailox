use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use mailox_core::{MailoxError, Result};

/// Pure-Rust IPv4 / IPv6 CIDR prefix matcher for whitelist checking.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CidrNet {
    V4 { network: u32, mask: u32 },
    V6 { network: u128, mask: u128 },
}

impl CidrNet {
    pub fn parse(input: &str) -> Result<Self> {
        let trimmed = input.trim();
        let (addr_str, prefix_opt) = match trimmed.split_once('/') {
            Some((a, p)) => (a, Some(p)),
            None => (trimmed, None),
        };
        let ip: IpAddr = addr_str
            .parse()
            .map_err(|_| MailoxError::Config(format!("invalid CIDR IP '{input}'")))?;
        match ip {
            IpAddr::V4(v4) => {
                let prefix: u32 = match prefix_opt {
                    Some(p) => p.parse().map_err(|_| {
                        MailoxError::Config(format!("invalid IPv4 prefix in '{input}'"))
                    })?,
                    None => 32,
                };
                if prefix > 32 {
                    return Err(MailoxError::Config(format!(
                        "IPv4 prefix > 32 in '{input}'"
                    )));
                }
                let mask = if prefix == 0 {
                    0
                } else {
                    !0u32 << (32 - prefix)
                };
                Ok(Self::V4 {
                    network: u32::from(v4) & mask,
                    mask,
                })
            }
            IpAddr::V6(v6) => {
                let prefix: u32 = match prefix_opt {
                    Some(p) => p.parse().map_err(|_| {
                        MailoxError::Config(format!("invalid IPv6 prefix in '{input}'"))
                    })?,
                    None => 128,
                };
                if prefix > 128 {
                    return Err(MailoxError::Config(format!(
                        "IPv6 prefix > 128 in '{input}'"
                    )));
                }
                let mask = if prefix == 0 {
                    0
                } else {
                    !0u128 << (128 - prefix)
                };
                Ok(Self::V6 {
                    network: u128::from(v6) & mask,
                    mask,
                })
            }
        }
    }

    pub fn contains(self, ip: IpAddr) -> bool {
        match (self, ip) {
            (Self::V4 { network, mask }, IpAddr::V4(v4)) => (u32::from(v4) & mask) == network,
            (Self::V6 { network, mask }, IpAddr::V6(v6)) => (u128::from(v6) & mask) == network,
            (Self::V4 { .. }, IpAddr::V6(v6)) => {
                // Support IPv4-mapped IPv6 addresses
                if let Some(v4) = v6.to_ipv4_mapped() {
                    self.contains(IpAddr::V4(v4))
                } else {
                    false
                }
            }
            (Self::V6 { .. }, IpAddr::V4(v4)) => {
                let mapped: Ipv6Addr = v4.to_ipv6_mapped();
                let _ = Ipv4Addr::UNSPECIFIED;
                self.contains(IpAddr::V6(mapped))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cidr_matching_v4_and_v6() {
        let net4 = CidrNet::parse("10.0.0.0/8").expect("v4");
        assert!(net4.contains("10.42.1.5".parse().unwrap()));
        assert!(!net4.contains("192.168.1.1".parse().unwrap()));

        let net6 = CidrNet::parse("fe80::/10").expect("v6");
        assert!(net6.contains("fe80::1".parse().unwrap()));
        assert!(!net6.contains("2001:db8::1".parse().unwrap()));
    }
}
