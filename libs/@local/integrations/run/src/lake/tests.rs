use duckdb::Connection;
use pretty_assertions::assert_eq;
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};
use uuid::Uuid;

use super::{Lake, LakeError, SourceFile, connect};
use crate::{
    Integration, Storage,
    testing::{error_of, minio, minio_settings},
};

const SOURCE: &str = "
name: linear
resources:
  - name: issues
    primary_key: id
    columns:
      id: { data_type: text, nullable: false }
      title: { data_type: text }
      number: { data_type: bigint }
      estimate: { data_type: double }
      trashed: { data_type: bool }
      due_date: { data_type: date }
      updated_at: { data_type: timestamp }
      extra: { data_type: json }
      deleted: { data_type: bool, hard_delete: true }
  - name: issue_labels
    primary_key: [issue_id, label_id]
    columns:
      issue_id: { data_type: text, nullable: false }
      label_id: { data_type: text, nullable: false }
  - name: issue_ids
";

/// Starts `DuckDB` as [`Lake::open`] does, with `MinIO` on `port` in place of the environment.
pub(crate) fn connected(port: u16) -> Connection {
    let connection = connect().expect("should start DuckDB");
    connection
        .execute_batch(&format!(
            "SET s3_endpoint = 'localhost:{port}';
             SET s3_use_ssl = false;
             SET s3_access_key_id = 'minioadmin';
             SET s3_secret_access_key = 'minioadmin';"
        ))
        .expect("should give DuckDB the access to MinIO");
    connection
}

async fn open(port: u16, storage: &Storage) -> Lake {
    let mut lake = Lake::open_with(connected(port), storage)
        .await
        .expect("should open the lake");
    let source = SourceFile::parse(SOURCE).expect("should be a source file");
    lake.create_tables(&source)
        .expect("should create the tables");
    lake
}

pub(crate) fn integration(port: u16) -> Storage {
    let web = WebId::new(Uuid::from_u128(0x0000_0000_0000_4000_8000_0000_0000_0001));
    let integration = Integration::new(web, "linear", EntityUuid::new(Uuid::now_v7()))
        .expect("should be an integration");
    Storage::open(minio_settings(port), "s3://integrations", integration)
        .expect("should open the bucket")
}

fn run(lake: &Lake, statements: &str) {
    lake.connection
        .execute_batch(statements)
        .expect("should run the statements");
}

/// The first column of each row that `query` returns.
pub(crate) fn read(lake: &Lake, query: &str) -> Vec<String> {
    lake.connection
        .prepare(query)
        .expect("should be a query")
        .query_map([], |row| row.get(0))
        .expect("should run the query")
        .collect::<Result<_, _>>()
        .expect("should read the rows")
}

const TITLES: &str = "SELECT title FROM lake.bronze.issues ORDER BY id";

#[tokio::test]
async fn each_integration_keeps_its_own_lake() {
    let (_minio, port) = minio().await;
    let (first, second) = (integration(port), integration(port));
    let add = |lake: &Lake, title: &str, number: u32| {
        run(
            lake,
            &format!(
                "INSERT INTO lake.history.issues (id, title, _run, _index, _operation)
                 VALUES ('{title}', '{title}', {number}, 0, 'create')"
            ),
        );
    };

    for (storage, title, number) in [(&first, "a", 1), (&second, "other", 1), (&first, "b", 2)] {
        let lake = open(port, storage).await;
        add(&lake, title, number);
        lake.save(storage).await.expect("should save the lake");
    }
    assert_eq!(read(&open(port, &first).await, TITLES), ["a", "b"]);
    assert_eq!(read(&open(port, &second).await, TITLES), ["other"]);

    let (earlier, later) = (open(port, &first).await, open(port, &first).await);
    add(&earlier, "c", 3);
    add(&later, "lost", 3);
    earlier.save(&first).await.expect("should save the lake");
    assert_eq!(
        error_of(later.save(&first).await),
        LakeError::Changed,
        "a lake that was saved since should not be replaced"
    );
    assert_eq!(read(&open(port, &first).await, TITLES), ["a", "b", "c"]);
}

#[tokio::test]
async fn tables_and_their_latest_rows() {
    let (_minio, port) = minio().await;
    let lake = open(port, &integration(port)).await;
    assert_eq!(
        read(
            &lake,
            r#"SELECT concat_ws(' ', column_name, column_type, if("null" = 'NO', 'required', NULL))
               FROM (DESCRIBE lake.history.issues)"#
        ),
        [
            "id VARCHAR required",
            "title VARCHAR",
            "number BIGINT",
            "estimate DOUBLE",
            "trashed BOOLEAN",
            "due_date DATE",
            "updated_at TIMESTAMP WITH TIME ZONE",
            "extra JSON",
            "_run INTEGER required",
            "_index INTEGER required",
            "_operation VARCHAR required",
            "_hash VARCHAR",
        ]
    );

    run(
        &lake,
        "INSERT INTO lake.history.issues (id, title, _run, _index, _operation) VALUES
             ('ABC-1', 'Old', 1, 1, 'update'), ('ABC-1', 'Older', 1, 0, 'create'),
             ('ABC-2', 'Two', 1, 0, 'create'),
             ('ABC-1', 'New', 2, 0, 'update'), ('ABC-2', NULL, 10, 0, 'delete');
         INSERT INTO lake.history.issue_labels
             (issue_id, label_id, _run, _index, _operation) VALUES
             ('ABC-1', 'bug', 1, 0, 'create'), ('ABC-1', 'urgent', 1, 0, 'create'),
             ('ABC-1', 'bug', 1, 1, 'delete');",
    );

    assert_eq!(read(&lake, TITLES), ["New"]);
    assert_eq!(
        read(&lake, "SELECT label_id FROM lake.bronze.issue_labels"),
        ["urgent"]
    );
    assert_eq!(
        read(
            &lake,
            "SELECT title FROM lake.history.issues WHERE _run = 1 ORDER BY id, _index"
        ),
        ["Older", "Old", "Two"]
    );

    run(
        &lake,
        "INSERT INTO lake.history.issues (id, title, _run, _index, _operation)
         VALUES ('ABC-2', 'Back', 11, 0, 'create')",
    );
    assert_eq!(read(&lake, TITLES), ["New", "Back"]);
}
