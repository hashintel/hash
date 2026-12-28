use error_stack::Report;
use object_store::path::Path as Location;
use serde::{Deserialize, Serialize};
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};

use super::StorageError;

/// An integration: a web's connection to a vendor, such as to one Linear workspace.
///
/// A web can have several integrations of one vendor, which differ in their `id`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Integration {
    web: WebId,
    vendor: Box<str>,
    id: EntityUuid,
}

impl Integration {
    /// The integration `id` of `web` with `vendor`.
    ///
    /// `id` is the UUID of the entity in the Graph that holds the integration's settings. It names
    /// the integration's place in the bucket.
    ///
    /// # Errors
    ///
    /// Returns [`StorageError::InvalidIntegration`] if `web` or `id` is not a valid UUID, which
    /// could be written to `run.json` but not read back, or if `vendor` cannot be one segment of a
    /// path as it is: it is empty, `.` or `..`, or holds a `/` or a character that the bucket would
    /// store encoded, such as `#`.
    pub fn new(
        web: WebId,
        vendor: impl Into<Box<str>>,
        id: EntityUuid,
    ) -> Result<Self, Report<StorageError>> {
        let vendor = vendor.into();
        let stored = Location::from(&*vendor);
        if vendor.is_empty() || vendor.contains('/') || stored.as_ref() != &*vendor {
            return Err(Report::new(StorageError::InvalidIntegration));
        }
        let integration = Self { web, vendor, id };
        if serde_json::to_value(&integration)
            .and_then(serde_json::from_value::<Self>)
            .is_err()
        {
            return Err(Report::new(StorageError::InvalidIntegration));
        }
        Ok(integration)
    }

    /// The integration's place in the bucket. The layout is a storage format, so it must stay
    /// stable across releases.
    pub(super) fn place(&self) -> String {
        let Self { web, vendor, id } = self;
        format!("tenants/{web}/integrations/{vendor}/{id}")
    }
}
