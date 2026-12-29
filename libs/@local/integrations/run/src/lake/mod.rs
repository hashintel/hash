mod source_file;
#[cfg(test)]
mod tests;

use std::path::Path;

use duckdb::{Connection, params};
use error_stack::{Report, ResultExt as _};
use object_store::UpdateVersion;
use tempfile::TempDir;
use tokio::fs;

use self::source_file::{Column, Table};
pub use self::source_file::{SourceFile, SourceFileError};
use crate::storage::{S3Access, Storage};

/// The key of the file that names the lake's tables, their versions and their data files.
const CATALOG: &str = "lake/graph.ducklake";
/// Where the data files are.
const DATA: &str = "lake/graph.ducklake.files";
/// The name of the catalog's local copy.
const LOCAL_CATALOG: &str = "graph.ducklake";

/// Reports why a lake could not be opened, changed or saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum LakeError {
    #[display("the bucket could not be read or written")]
    Storage,
    #[display("the environment has no access key for the bucket")]
    NoAccessKey,
    #[display("the lake changed since it was opened")]
    Changed,
    #[display("the local copy of the catalog could not be read or written")]
    LocalCopy,
    #[display("DuckDB could not read or change the lake")]
    Database,
}

/// The `DuckLake` of one integration.
///
/// `DuckDB` reads and writes the data files in the bucket, and works on a local copy of the
/// catalog. What changed becomes part of the lake with [`Lake::save`]. Dropping the lake discards
/// it.
// TEMPORARY: the catalog is a file only until it is kept in Postgres. The local copy, `version`
// and `save` can then be removed, because DuckLake commits to Postgres itself.
#[derive(Debug)]
pub struct Lake {
    connection: Connection,
    /// Holds the local copy of the catalog.
    directory: TempDir,
    /// The version of the catalog that was opened, or `None` for a new lake.
    version: Option<UpdateVersion>,
}

impl Lake {
    /// Opens the lake of the integration that `storage` belongs to, or makes an empty one if there
    /// is none.
    ///
    /// The first call on a machine downloads `DuckDB`'s extensions for `DuckLake` and S3.
    ///
    /// # Errors
    ///
    /// - [`LakeError::Storage`] if the bucket cannot be read
    /// - [`LakeError::NoAccessKey`] if `storage` was opened without an access key, which `DuckDB`
    ///   needs
    /// - [`LakeError::LocalCopy`] if the local copy of the catalog cannot be written
    /// - [`LakeError::Database`] if an extension cannot be loaded or the lake is not valid
    pub async fn open(storage: &Storage) -> Result<Self, Report<LakeError>> {
        let access = storage
            .access()
            .ok_or_else(|| Report::new(LakeError::NoAccessKey))?;
        let directory = tempfile::tempdir().change_context(LakeError::LocalCopy)?;
        let catalog = directory.path().join(LOCAL_CATALOG);
        let stored = storage
            .read_versioned(CATALOG)
            .await
            .change_context(LakeError::Storage)?;
        let version = if let Some((bytes, version)) = stored {
            fs::write(&catalog, bytes)
                .await
                .change_context(LakeError::LocalCopy)?;
            Some(version)
        } else {
            None
        };
        let connection =
            attach(&catalog, storage.uri(), access).change_context(LakeError::Database)?;
        Ok(Self {
            connection,
            directory,
            version,
        })
    }

    /// Creates what the lake does not have yet for each table of `source`: the table in `history`
    /// that holds every version of its rows, and the view in `bronze` of the latest ones.
    ///
    /// A table that exists is left as it is, also if its columns differ.
    ///
    /// # Errors
    ///
    /// Returns [`LakeError::Database`] if a table cannot be created, such as one without a key.
    /// Then none is.
    pub fn create_tables(&mut self, source: &SourceFile) -> Result<(), Report<LakeError>> {
        let statements: String = source.stored_tables().map(create_table).collect();
        let transaction = self
            .connection
            .transaction()
            .change_context(LakeError::Database)?;
        transaction
            .execute_batch(&statements)
            .change_context(LakeError::Database)?;
        transaction.commit().change_context(LakeError::Database)
    }

    /// Writes the catalog to the bucket if nothing else saved it since the lake was opened.
    ///
    /// `storage` has to be the one that the lake was opened from.
    ///
    /// # Errors
    ///
    /// - [`LakeError::Changed`] if the lake was saved by another caller. It has to be opened again.
    /// - [`LakeError::Storage`] if the bucket cannot be written
    /// - [`LakeError::LocalCopy`] if the local copy of the catalog cannot be read
    /// - [`LakeError::Database`] if the lake cannot be closed
    pub async fn save(self, storage: &Storage) -> Result<(), Report<LakeError>> {
        // Detaching writes everything to the catalog file.
        self.connection
            .execute_batch("DETACH lake")
            .change_context(LakeError::Database)?;
        let catalog = fs::read(self.directory.path().join(LOCAL_CATALOG))
            .await
            .change_context(LakeError::LocalCopy)?;
        let saved = storage
            .replace_if(CATALOG, self.version, catalog.into())
            .await
            .change_context(LakeError::Storage)?;
        if saved {
            Ok(())
        } else {
            Err(Report::new(LakeError::Changed))
        }
    }
}

/// Opens the lake with the local file `catalog` and the data files under `uri`, or creates it.
fn attach(catalog: &Path, uri: &str, access: &S3Access) -> Result<Connection, duckdb::Error> {
    let connection = Connection::open_in_memory()?;
    connection.execute_batch(
        "INSTALL httpfs;
         LOAD httpfs;
         INSTALL ducklake;
         LOAD ducklake;",
    )?;
    create_secret(&connection, uri, access)?;
    connection.execute_batch(&format!(
        "ATTACH {} AS lake (DATA_PATH {});
         CALL lake.set_option('data_inlining_row_limit', 0);
         CREATE SCHEMA IF NOT EXISTS lake.history;
         CREATE SCHEMA IF NOT EXISTS lake.bronze;",
        quoted(&format!("ducklake:{}", catalog.display()), '\''),
        quoted(&format!("{uri}/{DATA}/"), '\''),
    ))?;
    Ok(connection)
}

/// Gives `connection` the access to everything under `uri`.
///
/// The values are bound, so that no statement holds the access key: `DuckDB`'s errors quote the
/// statement that failed.
fn create_secret(
    connection: &Connection,
    uri: &str,
    access: &S3Access,
) -> Result<(), duckdb::Error> {
    let server = access
        .endpoint
        .clone()
        .unwrap_or_else(|| format!("https://s3.{}.amazonaws.com", access.region));
    let tls = !server.starts_with("http://");
    // `DuckDB` takes the server without its scheme.
    let host = server.split_once("://").map_or(&*server, |(_, host)| host);
    connection.execute(
        "SET VARIABLE access = [?, ?, ?, ?, ?, ?, ?]",
        params![
            access.key_id,
            access.secret,
            access.session_token.as_deref().unwrap_or_default(),
            access.region,
            host.trim_end_matches('/'),
            tls.to_string(),
            uri,
        ],
    )?;
    connection.execute_batch(
        "CREATE TEMPORARY SECRET bucket (
             TYPE s3,
             KEY_ID (getvariable('access')[1]),
             SECRET (getvariable('access')[2]),
             SESSION_TOKEN (getvariable('access')[3]),
             REGION (getvariable('access')[4]),
             ENDPOINT (getvariable('access')[5]),
             USE_SSL (getvariable('access')[6]::BOOLEAN),
             SCOPE (getvariable('access')[7]),
             URL_STYLE 'path'
         );
         RESET VARIABLE access;",
    )
}

/// The statements that create the table and the view for `table`.
fn create_table(table: &Table) -> String {
    let name = quoted(&table.name, '"');
    let columns: Vec<_> = table
        .columns
        .iter()
        .map(|(column, Column { data_type })| {
            let required = if table.key().contains(column) {
                " NOT NULL"
            } else {
                ""
            };
            format!("{} {}{required}", quoted(column, '"'), data_type.sql())
        })
        .collect();
    let key = table
        .key()
        .iter()
        .map(|column| quoted(column, '"'))
        .collect::<Vec<_>>()
        .join(", ");
    format!(
        "CREATE TABLE IF NOT EXISTS lake.history.{name} (
             {},
             _run INTEGER NOT NULL,
             _operation VARCHAR NOT NULL,
             _hash VARCHAR
         );
         CREATE VIEW IF NOT EXISTS lake.bronze.{name} AS
             SELECT * EXCLUDE (_operation) FROM (
                 SELECT * FROM lake.history.{name}
                 QUALIFY row_number() OVER (PARTITION BY {key} ORDER BY _run DESC) = 1
             ) WHERE _operation <> 'delete';
        ",
        columns.join(", "),
    )
}

/// `text` as an SQL string (`'`) or name (`"`).
fn quoted(text: &str, quote: char) -> String {
    let escaped = text.replace(quote, &format!("{quote}{quote}"));
    format!("{quote}{escaped}{quote}")
}
