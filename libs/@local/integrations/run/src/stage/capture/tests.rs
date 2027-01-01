use duckdb::Connection;
use error_stack::Report;
use pretty_assertions::assert_eq;

use super::capture_with;
use crate::{
    Stage, complete,
    lake::{
        Lake, LakeError, SourceFile,
        tests::{connected, integration, read},
    },
    run::RunId,
    stage::{
        collect::place,
        tests::{FINISH, shell},
    },
    storage::Storage,
    testing::{error_of, minio, run_command, started},
};

const SOURCE: &str = "
name: gmail
resources:
  - name: messages
    primary_key: id
    columns:
      id: { data_type: text, nullable: false }
      snippet: { data_type: text }
      received_at: { data_type: timestamp }
      labels: { data_type: json }
      deleted: { data_type: bool, hard_delete: true }
  - name: message_labels
    primary_key: [message_id, label_id]
    columns:
      message_id: { data_type: text, nullable: false }
      label_id: { data_type: text, nullable: false }
      deleted: { data_type: bool, hard_delete: true }
  - name: labels
    primary_key: id
    columns:
      id: { data_type: text, nullable: false }
      position: { data_type: bigint }
      weight: { data_type: double }
      created_on: { data_type: date }
";

/// The hash of the message `HELLO`. It changes only if a value is written to the hash in another
/// way, and then every row that arrives again counts as updated once.
const HELLO_HASH: &str = "ca30306f3b2fd0e1111b5a2904f70458";
const HELLO: &str = r#"('m1', 'hello', to_timestamp(1767261600), '{"thread": 7}', NULL)"#;
/// The hash of the message `m2` of the first run. Its two empty columns are not part of it.
const BYE_HASH: &str = "e05b5fb258fe41ed8c016f3d0075c761";

/// A connection that writes files as dlt types them.
fn writer(port: u16) -> Connection {
    let connection = connected(port);
    connection
        .execute_batch(
            "CREATE TABLE messages (
                 id VARCHAR, snippet VARCHAR, received_at TIMESTAMPTZ, labels VARCHAR,
                 deleted BOOLEAN
             );
             CREATE TABLE message_labels (message_id VARCHAR, label_id VARCHAR, deleted BOOLEAN);
             CREATE TABLE labels (id VARCHAR, position BIGINT, weight DOUBLE, created_on DATE);",
        )
        .expect("should create the tables");
    connection
}

/// Opens the lake in another time zone than UTC, which must not change a hash.
async fn open(port: u16, storage: &Storage) -> Result<Lake, Report<LakeError>> {
    let connection = connected(port);
    connection
        .execute_batch("SET TimeZone = 'Asia/Tokyo'")
        .expect("should set the time zone");
    Lake::open_with(connection, storage).await
}

/// Per run, the files it collected: the table, the number of the load, and the rows.
fn files_of_runs() -> [Vec<(&'static str, u32, String)>; 4] {
    [
        vec![
            (
                "messages",
                1,
                format!("{HELLO}, ('m2', 'bye', NULL, NULL, NULL)"),
            ),
            (
                "message_labels",
                1,
                "('m1', 'inbox', NULL), ('m1', 'work', NULL)".to_owned(),
            ),
            (
                "labels",
                1,
                "('inbox', 1, 0.5, '2026-01-01'), ('work', 2, 1.5, '2026-01-02')".to_owned(),
            ),
        ],
        // `m1` is unchanged. `m2` comes in two files with three states, and is repeated once. `m3`
        // was never held, and is reported as deleted before and after it comes.
        vec![
            (
                "messages",
                1,
                format!("{HELLO}, ('m2', 'old', NULL, NULL, NULL)"),
            ),
            (
                "messages",
                2,
                "('m2', 'older', NULL, NULL, NULL), ('m2', 'older', NULL, NULL, NULL), ('m3', \
                 NULL, NULL, NULL, true), ('m3', 'short', NULL, NULL, NULL), ('m2', 'edited', \
                 NULL, NULL, NULL), ('m3', NULL, NULL, NULL, true)"
                    .to_owned(),
            ),
            ("message_labels", 1, "('m1', 'work', true)".to_owned()),
            // `labels` has no column that marks a deleted row. `inbox` is unchanged, and `work`
            // changes a number here, then a date, then a fraction.
            (
                "labels",
                1,
                "('inbox', 1, 0.5, '2026-01-01'), ('work', 3, 1.5, '2026-01-02')".to_owned(),
            ),
        ],
        vec![
            (
                "messages",
                1,
                "('m1', NULL, NULL, NULL, true), ('m2', 'edited', NULL, NULL, NULL)".to_owned(),
            ),
            // The link is held as deleted, and is reported as deleted again.
            ("message_labels", 1, "('m1', 'work', true)".to_owned()),
            ("labels", 1, "('work', 3, 1.5, '2026-02-02')".to_owned()),
        ],
        // What was deleted comes back.
        vec![
            ("messages", 1, HELLO.to_owned()),
            ("message_labels", 1, "('m1', 'work', NULL)".to_owned()),
            ("labels", 1, "('work', 3, 2.5, '2026-02-02')".to_owned()),
        ],
    ]
}

/// Writes `rows` as the file `load` of `table` below `collected`.
fn store(writer: &Connection, collected: &str, table: &str, load: u32, rows: &str) {
    writer
        .execute_batch(&format!(
            "TRUNCATE {table};
             INSERT INTO {table} VALUES {rows};
             COPY {table} TO '{collected}/{table}/{load}.parquet';"
        ))
        .expect("should store the file");
}

/// Each run adds a version of the rows that changed, and nothing for the others.
#[tokio::test]
async fn runs_add_only_what_changed() {
    let (_minio, port) = minio().await;
    let storage = integration(port);
    let source = SourceFile::parse(SOURCE).expect("should be a source file");
    let writer = writer(port);

    for (number, files) in (1..).zip(&files_of_runs()) {
        let run = RunId::new();
        started(&storage, run).await;
        run_command(&storage, run, Stage::Collect, shell(FINISH))
            .await
            .expect("should finish collect");
        let collected = format!("{}/{}", storage.uri(), place(run));
        for (table, load, rows) in files {
            store(&writer, &collected, table, *load, rows);
        }
        capture_with(&storage, run, &source, async |storage| {
            open(port, storage).await
        })
        .await
        .expect("should capture the run");
        // A capture that stopped after it saved the lake does its work again, and adds nothing.
        let mut lake = open(port, &storage).await.expect("should open the lake");
        lake.capture(&source, &collected, number)
            .expect("should capture the run again");
        lake.save(&storage).await.expect("should save the lake");
        complete(&storage, run)
            .await
            .expect("should complete the run");
    }

    let mut lake = open(port, &storage).await.expect("should open the lake");
    let versions = "SELECT concat_ws(' ', _run, _index, _operation, id, snippet)
                    FROM lake.history.messages ORDER BY _run, id, _index";
    assert_eq!(
        read(&lake, versions),
        [
            "1 0 create m1 hello",
            "1 0 create m2 bye",
            "2 0 update m2 old",
            "2 1 update m2 older",
            "2 2 update m2 edited",
            "2 0 create m3 short",
            "2 1 delete m3",
            "3 0 delete m1",
            "4 0 create m1 hello",
        ]
    );
    assert_eq!(
        read(
            &lake,
            "SELECT concat_ws(' ', _run, _operation, message_id, label_id)
             FROM lake.history.message_labels ORDER BY _run, label_id"
        ),
        [
            "1 create m1 inbox",
            "1 create m1 work",
            "2 delete m1 work",
            "4 create m1 work",
        ]
    );
    assert_eq!(
        read(
            &lake,
            "SELECT concat_ws(' ', _run, _operation, id, position, weight, created_on)
             FROM lake.history.labels ORDER BY _run, id"
        ),
        [
            "1 create inbox 1 0.5 2026-01-01",
            "1 create work 2 1.5 2026-01-02",
            "2 update work 3 1.5 2026-01-02",
            "3 update work 3 1.5 2026-02-02",
            "4 update work 3 2.5 2026-02-02",
        ]
    );
    assert_eq!(
        read(
            &lake,
            "SELECT DISTINCT snippet || ' ' || _hash FROM lake.history.messages
             WHERE snippet IN ('bye', 'hello') ORDER BY 1"
        ),
        [format!("bye {BYE_HASH}"), format!("hello {HELLO_HASH}")]
    );
    assert_eq!(
        read(
            &lake,
            "SELECT id || ' ' || snippet FROM lake.bronze.messages ORDER BY id"
        ),
        ["m1 hello", "m2 edited"]
    );

    // A file that cannot be captured leaves every table as it was: a label without a key.
    let broken = format!("{}/runs/broken/collect", storage.uri());
    store(
        &writer,
        &broken,
        "messages",
        1,
        "('m9', 'new', NULL, NULL, NULL)",
    );
    store(&writer, &broken, "labels", 1, "(NULL, 1, 1.0, NULL)");
    assert_eq!(
        error_of(lake.capture(&source, &broken, 5)),
        LakeError::Database
    );
    assert_eq!(read(&lake, versions).len(), 9, "no message should be added");
}
