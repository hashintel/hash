use bytes::Bytes;
use error_stack::{Report, ResultExt as _};
use object_store::{
    ObjectStoreExt as _, PutMode, PutOptions, PutPayload, UpdateVersion, path::Path as Location,
};

use super::{Storage, StorageError};

impl Storage {
    /// Returns the bytes at `key` and their version, or `None` if the key is missing.
    pub(crate) async fn read_versioned(
        &self,
        key: &str,
    ) -> Result<Option<(Bytes, UpdateVersion)>, Report<StorageError>> {
        let result = match self.store.get(&Location::from(key)).await {
            Ok(result) => result,
            Err(object_store::Error::NotFound { .. }) => return Ok(None),
            Err(error) => return Err(Report::new(error).change_context(StorageError::Read)),
        };
        let version = UpdateVersion {
            e_tag: result.meta.e_tag.clone(),
            version: result.meta.version.clone(),
        };
        let bytes = result.bytes().await.change_context(StorageError::Read)?;
        Ok(Some((bytes, version)))
    }

    /// Writes `bytes` to `key` if the file there still has the version `expected`, or if the key
    /// is missing when `expected` is `None`.
    ///
    /// Returns `false` if the file has another version. That can be the one this call wrote: when
    /// the answer to a write is lost, it is sent again and refused. The check and the write are one
    /// step, also across processes.
    pub(crate) async fn replace_if(
        &self,
        key: &str,
        expected: Option<UpdateVersion>,
        bytes: Bytes,
    ) -> Result<bool, Report<StorageError>> {
        let options = PutOptions::from(expected.map_or(PutMode::Create, PutMode::Update));
        match self
            .store
            .put_opts(&Location::from(key), PutPayload::from(bytes), options)
            .await
        {
            Ok(_) => Ok(true),
            Err(
                object_store::Error::AlreadyExists { .. }
                | object_store::Error::Precondition { .. },
            ) => Ok(false),
            Err(error) => Err(Report::new(error).change_context(StorageError::Write)),
        }
    }
}
