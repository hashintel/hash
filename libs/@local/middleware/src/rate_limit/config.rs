//! Configuration for the request rate limits.

use core::{net::IpAddr, num::NonZeroU32};

use http::HeaderName;

use super::address::{self, UnreadableAddress};

static X_FORWARDED_FOR: HeaderName = HeaderName::from_static("x-forwarded-for");
static CF_CONNECTING_IP: HeaderName = HeaderName::from_static("cf-connecting-ip");

/// Whether a request over its budget is denied or served.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "clap", derive(clap::ValueEnum))]
pub enum RateLimitMode {
    /// Deny the request with `429 Too Many Requests`.
    #[default]
    Enforce,
    /// Serve the request unchanged, recording the denial as `would_deny`.
    Observe,
}

/// Where the client address of a request is read from.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "clap", derive(clap::ValueEnum))]
pub enum ClientIpSource {
    /// The address of the connection.
    #[default]
    ConnectInfo,
    /// The rightmost address of the last `X-Forwarded-For` header, as appended by the closest
    /// proxy.
    XForwardedFor,
    /// The last `CF-Connecting-IP` header, as written by Cloudflare.
    CfConnectingIp,
}

impl ClientIpSource {
    /// Returns the header carrying the address, or [`None`] when the connection itself does.
    #[must_use]
    pub(super) const fn header(self) -> Option<&'static HeaderName> {
        match self {
            Self::ConnectInfo => None,
            Self::XForwardedFor => Some(&X_FORWARDED_FOR),
            Self::CfConnectingIp => Some(&CF_CONNECTING_IP),
        }
    }

    /// Returns the whole address of the client that sent `request`, read from this source.
    ///
    /// A v4-mapped IPv6 address is returned as the IPv4 address it maps. A header source never
    /// falls back to the address of the connection, which is the proxy's.
    ///
    /// # Errors
    ///
    /// - [`HeaderMissing`], [`HeaderNotAscii`] or [`Unparsable`] if the configured header does not
    ///   hold an address
    /// - [`NoConnection`] if the source is [`Self::ConnectInfo`] and the router was served without
    ///   [`ConnectInfo`]
    ///
    /// [`HeaderMissing`]: UnreadableAddress::HeaderMissing
    /// [`HeaderNotAscii`]: UnreadableAddress::HeaderNotAscii
    /// [`Unparsable`]: UnreadableAddress::Unparsable
    /// [`NoConnection`]: UnreadableAddress::NoConnection
    /// [`ConnectInfo`]: axum::extract::ConnectInfo
    pub fn client_address<B>(
        self,
        request: &http::Request<B>,
    ) -> Result<IpAddr, UnreadableAddress> {
        let address = match self.header() {
            Some(header) => address::header_address(request, header)?,
            None => address::peer_address(request).ok_or(UnreadableAddress::NoConnection)?,
        };
        Ok(address.to_canonical())
    }
}

/// Configuration for the request rate limits.
///
/// The address gate takes a per-second rate, the caller budgets take per-hour rates; each
/// pairs with a burst allowance naming how many requests a fresh key may send at once.
///
/// How a deployment reads these values — command line, environment, file — is the service's own
/// layer over this struct.
#[derive(Debug, Clone)]
pub struct RateLimitConfig {
    /// Whether a request over its budget is denied or served.
    pub rate_limit_mode: RateLimitMode,

    /// Where the client address of a request is read from.
    ///
    /// A forwarded header is trustworthy only where a proxy owns the entry that is read; on
    /// traffic reaching the service directly, it lets a client pick its own budget. Reading from
    /// the connection instead keys every caller behind a proxy into one shared budget.
    pub client_ip_source: ClientIpSource,

    /// Sustained requests per second each client address may send ahead of authentication.
    ///
    /// IPv6 addresses share a budget per /64 prefix, here and for the anonymous budget.
    pub rate_limit_gate_per_second: NonZeroU32,

    /// Requests a fresh client address may send at once ahead of authentication.
    pub rate_limit_gate_burst: NonZeroU32,

    /// Sustained requests per hour each client address may send anonymously.
    pub rate_limit_anonymous_per_hour: NonZeroU32,

    /// Requests a fresh client address may send anonymously at once.
    pub rate_limit_anonymous_burst: NonZeroU32,

    /// Sustained requests per hour each actor may send, counted across all its source addresses.
    pub rate_limit_actor_per_hour: NonZeroU32,

    /// Requests a fresh actor may send at once.
    pub rate_limit_actor_burst: NonZeroU32,
}

/// Actor and anonymous request quotas for one group of routes.
#[derive(Debug, Clone, Copy)]
pub struct CallerRateLimitConfig {
    /// Sustained anonymous requests per hour and client address.
    pub anonymous_per_hour: NonZeroU32,
    /// Requests a fresh anonymous client address may send at once.
    pub anonymous_burst: NonZeroU32,
    /// Sustained requests per hour and actor.
    pub actor_per_hour: NonZeroU32,
    /// Requests a fresh actor may send at once.
    pub actor_burst: NonZeroU32,
}

impl From<&RateLimitConfig> for CallerRateLimitConfig {
    fn from(config: &RateLimitConfig) -> Self {
        Self {
            anonymous_per_hour: config.rate_limit_anonymous_per_hour,
            anonymous_burst: config.rate_limit_anonymous_burst,
            actor_per_hour: config.rate_limit_actor_per_hour,
            actor_burst: config.rate_limit_actor_burst,
        }
    }
}
