// TEMPORARY: this whole module is a first DuckLake to test the stages with. It is replaced or
// changed when it is merged with the DuckLake that the dbt integration uses.

mod source_file;
#[cfg(test)]
pub(crate) mod tests;

use alloc::collections::BTreeSet;
use std::path::Path;

use duckdb::Connection;
use error_stack::{Report, ResultExt as _};
use object_store::UpdateVersion;
use tempfile::TempDir;
use tokio::fs;

use self::source_file::{Column, Table};
pub use self::source_file::{SourceFile, SourceFileError};
use crate::storage::Storage;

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
    /// - [`LakeError::LocalCopy`] if the local copy of the catalog cannot be written
    /// - [`LakeError::Database`] if an extension cannot be loaded or the lake is not valid
    pub async fn open(storage: &Storage) -> Result<Self, Report<LakeError>> {
        let connection = connect().change_context(LakeError::Database)?;
        Self::open_with(connection, storage).await
    }

    /// Opens the lake with a `connection` that can reach the bucket of `storage`.
    pub(crate) async fn open_with(
        connection: Connection,
        storage: &Storage,
    ) -> Result<Self, Report<LakeError>> {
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
        attach(&connection, &catalog, storage.uri()).change_context(LakeError::Database)?;
        Ok(Self {
            connection,
            directory,
            version,
        })
    }

    /// Creates what the lake does not have yet for each table of `source`: the table in `history`
    /// that holds every version of its rows, and the view in `bronze` of the latest ones.
    ///
    /// A table that exists is left as it is, also if its columns differ. The column that marks a
    /// row as deleted is not a column of the lake: capture turns it into the operation.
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

    /// Adds the rows in the files below `collected` that changed to `history`, as the versions of
    /// the run with `number`. All tables are written, or none.
    ///
    /// `collected` is the address of a folder with a folder of Parquet files per table, as dlt
    /// leaves it. A table without files is left as it is. Doing this again for the same run adds
    /// nothing.
    ///
    /// # Errors
    ///
    /// Returns [`LakeError::Database`] if a file cannot be read, lacks a column of `source` or
    /// holds a value that does not fit its column.
    pub(crate) fn capture(
        &mut self,
        source: &SourceFile,
        collected: &str,
        number: u32,
    ) -> Result<(), Report<LakeError>> {
        let transaction = self
            .connection
            .transaction()
            .change_context(LakeError::Database)?;
        let with_files =
            tables_with_files(&transaction, collected).change_context(LakeError::Database)?;
        let statements: String = source
            .stored_tables()
            .filter(|table| with_files.contains(&table.name))
            .map(|table| capture_table(table, collected, number))
            .collect();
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

/// Starts `DuckDB` with the access to S3 that the environment gives.
fn connect() -> Result<Connection, duckdb::Error> {
    let connection = Connection::open_in_memory()?;
    // TEMPORARY: DuckDB reads the access key for S3 from the environment itself, when it loads
    // httpfs. The key has to come from the secret store instead.
    connection.execute_batch(
        "INSTALL httpfs;
         LOAD httpfs;
         INSTALL ducklake;
         LOAD ducklake;
         SET s3_url_style = 'path';",
    )?;
    Ok(connection)
}

/// Opens the lake with the local file `catalog` and the data files under `uri`, or creates it.
fn attach(connection: &Connection, catalog: &Path, uri: &str) -> Result<(), duckdb::Error> {
    connection.execute_batch(&format!(
        "ATTACH {} AS lake (DATA_PATH {});
         CALL lake.set_option('data_inlining_row_limit', 0);
         CREATE SCHEMA IF NOT EXISTS lake.history;
         CREATE SCHEMA IF NOT EXISTS lake.bronze;",
        quoted(&format!("ducklake:{}", catalog.display()), '\''),
        quoted(&format!("{uri}/{DATA}/"), '\''),
    ))
}

/// The statements that create the table and the view for `table`.
fn create_table(table: &Table) -> String {
    let name = quoted(&table.name, '"');
    let columns: Vec<_> = table
        .kept()
        .map(|(column, Column { data_type, .. })| {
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

/// The names of the tables that have a folder with Parquet files below `collected`.
fn tables_with_files(
    connection: &Connection,
    collected: &str,
) -> Result<BTreeSet<String>, duckdb::Error> {
    connection
        .prepare("SELECT DISTINCT parse_path(file)[-2] FROM glob(?)")?
        .query_map([format!("{collected}/*/*.parquet")], |row| row.get(0))?
        .collect()
}

/// The statement that adds the rows of `table` that changed, as the versions of run `number`.
///
/// 1. `incoming`: the rows of the run's files, deduped. Of the rows with one key, the last row of
///    the last file stays. dlt names a file after the time of its load.
/// 2. `hashed`: the hash of the columns that are not empty, each with its name, in the order of the
///    names. A row that the vendor reports as deleted gets none.
/// 3. `held`: the operation and the hash of the latest version in the lake, for those keys only.
/// 4. The result: `delete` for a held key that is reported as deleted, `create` for a key that is
///    not held or is held as deleted, `update` for a held key with another hash, and no row
///    otherwise.
fn capture_table(table: &Table, collected: &str, number: u32) -> String {
    let name = quoted(&table.name, '"');
    let files = quoted(&format!("{collected}/{}/*.parquet", table.name), '\'');
    let key = names(table.key());
    let columns = names(table.kept().map(|(column, _)| column));
    let typed = list(table.kept().map(|(column, Column { data_type, .. })| {
        let column = quoted(column, '"');
        format!("CAST({column} AS {}) AS {column}", data_type.sql())
    }));
    // Sorted by name, so that the hash does not depend on the order in which a source file lists
    // its columns.
    let mut sorted: Vec<_> = table.kept().collect();
    sorted.sort_unstable_by_key(|&(column, _)| column);
    let content = list(
        sorted
            .into_iter()
            .map(|(column, Column { data_type, .. })| {
                let value = data_type.hashed(&quoted(column, '"'));
                format!("{} || {value}", quoted(&format!("{column}="), '\''))
            }),
    );
    let deleted = table.deleted().map_or_else(
        || "false".to_owned(),
        |column| format!("coalesce({}, false)", quoted(column, '"')),
    );
    // Not settled whether `incoming` keeps deduping: the team has to discuss it. Today a row that a
    // run collected several times keeps its last state only, and the last row of a file is the
    // latest only if the vendor returns rows in that order.
    format!(
        "INSERT INTO lake.history.{name} ({columns}, _run, _operation, _hash)
         WITH incoming AS (
             SELECT {typed}, {deleted} AS _deleted
             FROM read_parquet({files}, filename = '_file', file_row_number = true)
             QUALIFY row_number() OVER (
                 PARTITION BY {key} ORDER BY _file DESC, file_row_number DESC
             ) = 1
         ), hashed AS (
             SELECT *, CASE WHEN NOT _deleted THEN md5(concat_ws(chr(31), {content})) END AS _hash
             FROM incoming
         ), held AS (
             SELECT {key}, arg_max({{'operation': _operation, 'hash': _hash}}, _run) AS _held
             FROM lake.history.{name} SEMI JOIN incoming USING ({key})
             GROUP BY {key}
         )
         SELECT {columns}, {number},
             CASE WHEN _deleted THEN 'delete'
                  WHEN _held IS NULL OR _held.operation = 'delete' THEN 'create'
                  ELSE 'update' END,
             hashed._hash
         FROM hashed LEFT JOIN held USING ({key})
         WHERE CASE WHEN _deleted THEN _held.operation <> 'delete'
                    ELSE _held IS NULL OR _held.hash IS DISTINCT FROM hashed._hash END;
        "
    )
}

/// `columns` as SQL names with commas between them.
fn names<'name>(columns: impl IntoIterator<Item = &'name String>) -> String {
    list(columns.into_iter().map(|column| quoted(column, '"')))
}

/// `parts` with commas between them.
fn list(parts: impl Iterator<Item = String>) -> String {
    parts.collect::<Vec<_>>().join(", ")
}

/// `text` as an SQL string (`'`) or name (`"`).
fn quoted(text: &str, quote: char) -> String {
    let escaped = text.replace(quote, &format!("{quote}{quote}"));
    format!("{quote}{escaped}{quote}")
}
