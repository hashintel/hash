mod folder;
mod integration;
#[cfg(test)]
mod tests;
mod versioned;

use alloc::sync::Arc;

use error_stack::{Report, ResultExt as _};
use object_store::{
    ObjectStore, aws::AmazonS3Builder, path::Path as Location, prefix::PrefixStore,
};

pub use self::integration::Integration;

/// Reports why a file in the bucket, or its local copy, could not be read or written.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum StorageError {
    #[display("the web, the vendor or the integration's ID is not valid")]
    InvalidIntegration,
    #[display("the bucket's settings are invalid")]
    InvalidBucket,
    #[display("the bucket could not be read")]
    Read,
    #[display("the bucket could not be written")]
    Write,
    #[display("a local file could not be read or written")]
    LocalFile,
}

/// One integration's place in the bucket, which holds everything its runs produce.
#[derive(Debug)]
pub struct Storage {
    store: Arc<dyn ObjectStore>,
    integration: Integration,
    /// The address of the integration's place.
    uri: Box<str>,
}

impl Storage {
    /// Opens the place of `integration` in the bucket at `bucket`, an `s3://bucket/prefix` URI.
    ///
    /// The region, the endpoint and the credentials come from the `AWS_*` environment variables, as
    /// [`AmazonS3Builder::from_env`] reads them. This includes the role of an ECS task.
    ///
    /// # Errors
    ///
    /// Returns [`StorageError::InvalidBucket`] if `bucket` is not an `s3://` URI, its prefix holds
    /// a character that the bucket would store encoded, such as `#`, or a setting in the
    /// environment is not valid. Credentials are checked by the first request, not here.
    pub fn s3(bucket: &str, integration: Integration) -> Result<Self, Report<StorageError>> {
        Self::open(AmazonS3Builder::from_env(), bucket, integration)
    }

    pub(crate) fn open(
        settings: AmazonS3Builder,
        bucket: &str,
        integration: Integration,
    ) -> Result<Self, Report<StorageError>> {
        let uri = format!("{}/{}", bucket.trim_end_matches('/'), integration.place());
        let (name, prefix) = uri
            .strip_prefix("s3://")
            .and_then(|path| path.split_once('/'))
            .filter(|(name, prefix)| {
                !name.is_empty() && Location::from(*prefix).as_ref() == *prefix
            })
            .ok_or_else(|| Report::new(StorageError::InvalidBucket))?;
        let store = settings
            .with_bucket_name(name)
            .build()
            .change_context(StorageError::InvalidBucket)?;
        Ok(Self {
            store: Arc::new(PrefixStore::new(store, prefix)),
            integration,
            uri: uri.into(),
        })
    }

    pub(crate) const fn integration(&self) -> &Integration {
        &self.integration
    }

    pub(crate) const fn uri(&self) -> &str {
        &self.uri
    }

    /// The place of `integration` in `store`, for tests.
    #[cfg(test)]
    pub(crate) fn new(store: Arc<dyn ObjectStore>, integration: Integration) -> Self {
        Self {
            store,
            uri: format!("memory:///{}", integration.place()).into(),
            integration,
        }
    }
}
