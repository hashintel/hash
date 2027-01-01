use error_stack::Report;
use object_store::path::Path as Location;
use serde::{Deserialize, Serialize};
use type_system::principal::actor_group::WebId;

use super::StorageError;

/// An integration: the account of a vendor that a web is connected to.
///
/// A web can connect several accounts of one vendor. Each is an integration of its own.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Integration {
    web: WebId,
    vendor: Box<str>,
    account: Box<str>,
}

impl Integration {
    /// The integration of `web` with the `account` of `vendor`.
    ///
    /// `account` is the ID the vendor gives the account. It names the integration's place in the
    /// bucket, so it has to stay the same when the account is renamed.
    ///
    /// # Errors
    ///
    /// Returns [`StorageError::InvalidIntegration`] if `web` is not a valid UUID, which could be
    /// written to `run.json` but not read back, or if `vendor` or `account` cannot be one segment
    /// of a path as it is: it is empty, `.` or `..`, or holds a `/` or a character that the bucket
    /// would store encoded, such as `#`.
    pub fn new(
        web: WebId,
        vendor: impl Into<Box<str>>,
        account: impl Into<Box<str>>,
    ) -> Result<Self, Report<StorageError>> {
        let integration = Self {
            web,
            vendor: vendor.into(),
            account: account.into(),
        };
        if serde_json::to_value(web)
            .and_then(serde_json::from_value::<WebId>)
            .is_err()
        {
            return Err(Report::new(StorageError::InvalidIntegration));
        }
        for segment in [&integration.vendor, &integration.account] {
            let stored = Location::from(&**segment);
            if segment.is_empty() || segment.contains('/') || stored.as_ref() != &**segment {
                return Err(Report::new(StorageError::InvalidIntegration));
            }
        }
        Ok(integration)
    }

    /// The integration's place in the bucket. The layout is a storage format, so it must stay
    /// stable across releases.
    pub(super) fn place(&self) -> String {
        let Self {
            web,
            vendor,
            account,
        } = self;
        format!("tenants/{web}/integrations/{vendor}/{account}")
    }
}
