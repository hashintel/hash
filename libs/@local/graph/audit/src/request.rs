//! The HTTP request a store operation serves.

use core::{fmt, net::IpAddr};

use type_system::provenance::UserAgent;
use uuid::Uuid;

/// The ID of a request a client made.
///
/// The Graph gives every HTTP request an ID of its own. A request presenting the service secret
/// instead brings the ID of the client request it serves, which the Graph requests serving that
/// client request then share. The Graph answers with the ID in the `Request-Id` header.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
#[repr(transparent)]
pub struct RequestId(Uuid);

impl RequestId {
    #[must_use]
    pub const fn new(uuid: Uuid) -> Self {
        Self(uuid)
    }
}

impl From<RequestId> for Uuid {
    fn from(request_id: RequestId) -> Self {
        request_id.0
    }
}

impl fmt::Display for RequestId {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(&self.0, formatter)
    }
}

/// What the Graph learns about the client from the HTTP request an operation serves.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientRequest {
    /// The ID the Graph answers the request with.
    pub id: RequestId,
    /// The address of the client, read from the source the server reads it from, [`None`] if the
    /// source does not name it. The API server reads the source the deployment configures, the
    /// admin server the address of the connection.
    pub client_ip: Option<IpAddr>,
    /// The `User-Agent` the client sent, cut to [`UserAgent::MAX_LENGTH`], [`None`] if it sent
    /// none, an empty one, or one that is not visible ASCII.
    pub user_agent: Option<UserAgent>,
}
