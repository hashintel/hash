use alloc::{boxed::Box, vec::Vec};
use core::{
    error::Error,
    net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr},
};
use std::io;

use reqwest::dns::{Addrs, Name, Resolve, Resolving};
use tokio::net::lookup_host;
use url::Host;

use crate::WebhookUrl;

/// Which addresses a sender may send to.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum Destinations {
    /// Only addresses on the public internet.
    Public,
    /// Any address, private ones included, for tests and local development.
    Any,
}

impl Destinations {
    /// Whether the host of `url` may be sent to, if it is an address.
    ///
    /// A host name is checked when it is resolved, by [`PublicResolver`].
    pub(crate) fn permits(self, url: &WebhookUrl) -> bool {
        match (self, url.as_url().host()) {
            (Self::Any, _) | (Self::Public, Some(Host::Domain(_))) => true,
            (Self::Public, None) => false,
            (Self::Public, Some(Host::Ipv4(address))) => is_public(IpAddr::V4(address)),
            (Self::Public, Some(Host::Ipv6(address))) => is_public(IpAddr::V6(address)),
        }
    }
}

/// The error of resolving a name to an address that is not public.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the destination resolves to an address that is not public")]
pub(crate) struct PrivateDestination;

impl PrivateDestination {
    /// Whether `error`, or an error it wraps, is a [`PrivateDestination`].
    pub(crate) fn caused(error: &(dyn Error + 'static)) -> bool {
        let mut current = Some(error);
        while let Some(error) = current {
            if error.is::<Self>() {
                return true;
            }
            current = error.source();
        }
        false
    }
}

/// The addresses that a name resolved to, every one of them public.
#[derive(Debug)]
pub(crate) struct PublicAddresses(Vec<SocketAddr>);

impl TryFrom<Vec<SocketAddr>> for PublicAddresses {
    type Error = Box<dyn Error + Send + Sync>;

    /// Fails with [`PrivateDestination`] if any address is not public, so a name with one public
    /// and one private address is refused as a whole, and with a not-found error if there is no
    /// address.
    fn try_from(addresses: Vec<SocketAddr>) -> Result<Self, Self::Error> {
        if addresses.is_empty() {
            return Err(Box::new(io::Error::new(
                io::ErrorKind::NotFound,
                "the name resolves to no address",
            )));
        }
        if addresses.iter().any(|address| !is_public(address.ip())) {
            return Err(Box::new(PrivateDestination));
        }
        Ok(Self(addresses))
    }
}

/// Resolves a name only to [`PublicAddresses`], and hands reqwest exactly those addresses to
/// connect to, so the name cannot resolve to another address between the check and the
/// connection.
pub(crate) struct PublicResolver;

impl Resolve for PublicResolver {
    fn resolve(&self, name: Name) -> Resolving {
        Box::pin(async move {
            let addresses = lookup_host((name.as_str(), 0)).await?.collect::<Vec<_>>();
            let PublicAddresses(addresses) = PublicAddresses::try_from(addresses)?;
            Ok(Box::new(addresses.into_iter()) as Addrs)
        })
    }
}

/// Whether `address` is on the public internet.
///
/// An IPv6 address that carries an IPv4 address, and that a network may translate to it, is
/// checked as the IPv4 address.
fn is_public(address: IpAddr) -> bool {
    match address {
        IpAddr::V4(address) => address.is_global() && !address.is_multicast(),
        IpAddr::V6(address) => embedded_ipv4(address).map_or_else(
            || address.is_global() && !address.is_multicast() && !is_site_local(address),
            |address| is_public(IpAddr::V4(address)),
        ),
    }
}

/// The IPv4 address in the last 32 bits of `address`, if `address` is in a range that carries
/// one: IPv4-mapped `::ffff:0:0/96`, IPv4-compatible `::/96`, IPv4-translated `::ffff:0:0:0/96`
/// and NAT64 `64:ff9b::/96`.
fn embedded_ipv4(address: Ipv6Addr) -> Option<Ipv4Addr> {
    let carries_ipv4 = matches!(
        address.segments(),
        [0, 0, 0, 0, 0, 0xFFFF | 0, _, _]
            | [0, 0, 0, 0, 0xFFFF, 0, _, _]
            | [0x64, 0xFF9B, 0, 0, 0, 0, _, _]
    );
    let [.., first, second, third, fourth] = address.octets();
    carries_ipv4.then(|| Ipv4Addr::new(first, second, third, fourth))
}

/// Whether `address` is in the deprecated site-local range `fec0::/10`.
const fn is_site_local(address: Ipv6Addr) -> bool {
    address.segments()[0] & 0xFFC0 == 0xFEC0
}

#[cfg(test)]
mod tests {
    use alloc::vec::Vec;
    use core::net::{IpAddr, SocketAddr};

    use reqwest::dns::{Name, Resolve as _};
    use rstest::rstest;

    use super::{Destinations, PrivateDestination, PublicAddresses, PublicResolver, is_public};
    use crate::WebhookUrl;

    /// Spec: "Server side request forgery (SSRF)".
    #[rstest]
    #[case::loopback("127.0.0.1")]
    #[case::private_10("10.0.0.1")]
    #[case::metadata("169.254.169.254")]
    #[case::multicast("224.0.0.1")]
    #[case::loopback_v6("::1")]
    #[case::site_local_v6("fec0::1")]
    #[case::mapped_loopback("::ffff:127.0.0.1")]
    #[case::compatible_loopback("::127.0.0.1")]
    #[case::translated_loopback("::ffff:0:127.0.0.1")]
    #[case::nat64_private("64:ff9b::10.0.0.1")]
    #[case::nat64_metadata("64:ff9b::169.254.169.254")]
    fn not_public(#[case] address: IpAddr) {
        assert!(!is_public(address), "{address} should not be public");
    }

    /// Spec: "Server side request forgery (SSRF)".
    #[rstest]
    #[case::v4("1.1.1.1")]
    #[case::mapped("::ffff:1.1.1.1")]
    #[case::nat64("64:ff9b::1.1.1.1")]
    fn public(#[case] address: IpAddr) {
        assert!(is_public(address), "{address} should be public");
    }

    /// Spec: "Server side request forgery (SSRF)".
    #[rstest]
    #[case::private_v4("https://10.0.0.1/hooks", false)]
    #[case::nat64_private("https://[64:ff9b::a00:1]/hooks", false)]
    #[case::public_v4("https://1.1.1.1/hooks", true)]
    #[case::domain("https://example.com/hooks", true)]
    fn public_permits_addresses(#[case] url: WebhookUrl, #[case] permitted: bool) {
        assert_eq!(
            Destinations::Public.permits(&url),
            permitted,
            "a public-only sender should permit {url:?} only if its address is public"
        );
        assert!(
            Destinations::Any.permits(&url),
            "a sender that permits any address should permit {url:?}"
        );
    }

    fn addresses(addresses: &[&str]) -> Vec<SocketAddr> {
        addresses
            .iter()
            .map(|address| {
                SocketAddr::new(
                    address
                        .parse()
                        .expect("the address should be an IP address"),
                    0,
                )
            })
            .collect()
    }

    /// Spec: "Server side request forgery (SSRF)".
    #[test]
    fn public_addresses_accepts_public() {
        PublicAddresses::try_from(addresses(&["1.1.1.1", "2606:4700:4700::1111"]))
            .expect("public addresses should be accepted");
    }

    /// Spec: "Server side request forgery (SSRF)".
    #[rstest]
    #[case::public_then_private(&["1.1.1.1", "10.0.0.5"])]
    #[case::private_then_public(&["10.0.0.5", "1.1.1.1"])]
    #[case::private(&["127.0.0.1"])]
    fn public_addresses_refuses_any_private(#[case] resolved: &[&str]) {
        let error = PublicAddresses::try_from(addresses(resolved))
            .expect_err("a name with a private address should be refused");

        assert!(
            PrivateDestination::caused(&*error),
            "{resolved:?} should be refused as a private destination"
        );
    }

    #[test]
    fn public_addresses_reports_no_address() {
        let error = PublicAddresses::try_from(addresses(&[]))
            .expect_err("a name with no address should not resolve");

        assert!(
            !PrivateDestination::caused(&*error),
            "a name with no address should not be reported as a private destination"
        );
    }

    /// Spec: "Server side request forgery (SSRF)".
    #[tokio::test]
    async fn resolver_resolves_public_address() {
        let resolved = PublicResolver
            .resolve("1.1.1.1".parse::<Name>().expect("the name should be valid"))
            .await
            .expect("a public address should resolve")
            .map(|address| address.ip())
            .collect::<Vec<_>>();

        assert_eq!(
            resolved,
            [IpAddr::from([1, 1, 1, 1])],
            "the resolver should hand on the public address"
        );
    }
}
