use std::path::Path;

use error_stack::{Report, ResultExt as _};
use futures_util::TryStreamExt as _;
use object_store::{ObjectStore as _, ObjectStoreExt as _, path::Path as Location};
use tokio::fs;
use walkdir::WalkDir;

use super::{Storage, StorageError};

impl Storage {
    /// Writes every file below the local `folder` to the same path below `key`.
    pub(crate) async fn upload(
        &self,
        folder: &Path,
        key: &str,
    ) -> Result<(), Report<StorageError>> {
        for entry in WalkDir::new(folder) {
            let entry = entry.change_context(StorageError::LocalFile)?;
            if entry.file_type().is_dir() {
                continue;
            }
            let path = entry
                .path()
                .strip_prefix(folder)
                .change_context(StorageError::LocalFile)?;
            let bytes = fs::read(entry.path())
                .await
                .change_context(StorageError::LocalFile)?;
            self.store
                .put(&format!("{key}/{}", path.display()).into(), bytes.into())
                .await
                .change_context(StorageError::Write)?;
        }
        Ok(())
    }

    /// Writes the files below `key` to the same paths below the local `folder`, but only those that
    /// are named in `names` or are in a folder named there.
    pub(crate) async fn download(
        &self,
        key: &str,
        names: &[&str],
        folder: &Path,
    ) -> Result<(), Report<StorageError>> {
        let prefix = Location::from(key);
        let mut files = self.store.list(Some(&prefix));
        while let Some(file) = files.try_next().await.change_context(StorageError::Read)? {
            let path: Location = file
                .location
                .prefix_match(&prefix)
                .into_iter()
                .flatten()
                .collect();
            let name = path.as_ref().split('/').next();
            if !name.is_some_and(|name| names.contains(&name)) {
                continue;
            }
            let result = self.store.get(&file.location).await;
            let bytes = result.change_context(StorageError::Read)?.bytes().await;
            let local = folder.join(path.as_ref());
            if let Some(parent) = local.parent() {
                fs::create_dir_all(parent)
                    .await
                    .change_context(StorageError::LocalFile)?;
            }
            fs::write(local, bytes.change_context(StorageError::Read)?)
                .await
                .change_context(StorageError::LocalFile)?;
        }
        Ok(())
    }
}
