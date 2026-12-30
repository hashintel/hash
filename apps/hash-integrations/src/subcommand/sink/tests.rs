//! Execute the exact hot-path SQL in embedded DuckDB, without extensions,
//! credentials, or external services. Live boundaries are tested by `sink/tests/live.py`.

use duckdb::Connection;
use serde_json::json;
use type_system::{knowledge::entity::id::EntityUuid, principal::actor_group::WebId};
use uuid::Uuid;

use super::request::{EntityQuery, Page};

#[test]
fn graph_queries_are_scoped_to_the_web_and_requested_identities() {
    let web = WebId::new(Uuid::new_v4());
    let id = EntityUuid::new(Uuid::new_v4());
    let query = json!(EntityQuery::identities(web, [id].into_iter()));
    assert_eq!(query["limit"], 2);
    assert_eq!(
        query["filter"],
        json!({"all": [
            {"equal": [{"path": ["webId"]}, {"parameter": web}]},
            {"any": [{"equal": [{"path": ["uuid"]}, {"parameter": id}]}]}
        ]})
    );
    assert_eq!(
        query["temporalAxes"],
        json!({
            "pinned": {"axis": "transactionTime", "timestamp": null},
            "variable": {"axis": "decisionTime", "interval": {"start": null, "end": null}}
        })
    );
    let page: Page = serde_json::from_value(json!({
        "entities": [], "cursor": [{"Uuid": id}]
    }))
    .expect("should recognize a truncated Graph response");
    assert!(page.cursor.is_some());
}

fn scheduler() -> Connection {
    let db = Connection::open_in_memory().expect("in-memory scheduler");
    db.execute_batch(
        "SET VARIABLE wave_size=10;
        CREATE TEMP TABLE queue (operation_id VARCHAR, generation BIGINT, ordinal BIGINT,
            entity_uuid INTEGER, action VARCHAR, left_uuid INTEGER, right_uuid INTEGER,
            status VARCHAR, due_ms BIGINT);
        CREATE TEMP TABLE confirmed (entity_uuid INTEGER, active BOOLEAN,
            left_uuid INTEGER, right_uuid INTEGER);",
    )
    .expect("scheduler relations");
    db
}

fn ready(db: &Connection) -> Vec<String> {
    db.prepare(include_str!("sql/ready.sql"))
        .expect("prepare scheduling query")
        .query_map([], |row| row.get(0))
        .expect("schedule jobs")
        .collect::<Result<_, _>>()
        .expect("operation ids")
}

#[test]
fn unconfirmed_endpoints_and_archived_heads_are_not_dependencies() {
    let db = scheduler();
    db.execute_batch(
        "INSERT INTO queue VALUES
        ('link',1,1,3,'upsert_link',1,2,'pending',NULL),
        ('left',1,2,1,'upsert_entity',NULL,NULL,'sending',NULL);
        INSERT INTO confirmed VALUES (2,false,NULL,NULL);",
    )
    .expect("stage link");
    assert_eq!(ready(&db), ["left"]);
    db.execute_batch(
        "DELETE FROM queue WHERE entity_uuid=1;
        INSERT INTO confirmed VALUES (1,true,NULL,NULL);",
    )
    .expect("confirm left");
    assert_eq!(ready(&db), Vec::<String>::new());
    db.execute_batch("UPDATE confirmed SET active=true")
        .expect("confirm right");
    assert_eq!(ready(&db), ["link"]);
}

#[test]
fn delayed_or_failed_head_only_blocks_its_own_chain() {
    let db = scheduler();
    db.execute_batch(
        "INSERT INTO queue VALUES
        ('failed',1,1,1,'upsert_entity',NULL,NULL,'failed',NULL),
        ('sleeping',1,2,2,'upsert_entity',NULL,NULL,'retry',epoch_ms(now())+60000),
        ('later',2,1,1,'archive_entity',NULL,NULL,'pending',NULL),
        ('independent',2,2,3,'upsert_entity',NULL,NULL,'pending',NULL),
        ('overtake',2,3,2,'upsert_entity',NULL,NULL,'pending',NULL);",
    )
    .expect("stage retries");
    assert_eq!(ready(&db), ["independent"]);
    db.execute_batch("UPDATE queue SET due_ms=0; SET VARIABLE wave_size=1")
        .expect("advance retry");
    assert_eq!(ready(&db), ["sleeping"]);
}

#[test]
fn archive_waits_for_existing_edges_but_not_for_future_incarnations() {
    let db = scheduler();
    db.execute_batch(
        "INSERT INTO confirmed VALUES (1,true,NULL,NULL), (2,true,NULL,NULL), (3,true,1,2);
        INSERT INTO queue VALUES
        ('archive',1,1,1,'archive_entity',NULL,NULL,'pending',NULL),
        ('unlink',1,2,3,'archive_link',1,2,'pending',NULL),
        ('restore',2,1,1,'upsert_entity',NULL,NULL,'pending',NULL),
        ('relink',2,2,3,'upsert_link',1,2,'pending',NULL);",
    )
    .expect("stage archive");
    assert_eq!(ready(&db), ["unlink"]);
    db.execute_batch(
        "UPDATE confirmed SET active=false WHERE entity_uuid=3;
        DELETE FROM queue WHERE operation_id='unlink'",
    )
    .expect("confirm unlink");
    assert_eq!(ready(&db), ["archive"]);
    db.execute_batch(
        "DELETE FROM queue WHERE operation_id='archive';
        UPDATE confirmed SET active=false WHERE entity_uuid=1",
    )
    .expect("archive endpoint");
    assert_eq!(ready(&db), ["restore"]);
}

#[test]
fn operation_keys_are_scoped_to_instance_version_and_identity() {
    let db = scheduler();
    db.execute_batch(include_str!("sql/dbt/functions.sql"))
        .expect("contract functions");
    let keys: i64 = db
        .query_row(
            "SELECT count(DISTINCT operation_key(instance, version_id, entity_id))
        FROM (VALUES ('a',1,1),('a',1,1),('b',1,1),('a',2,1),('a',1,2)) \
             x(instance,version_id,entity_id)",
            [],
            |row| row.get(0),
        )
        .expect("deterministic keys");
    assert_eq!(keys, 4);
}
