//! Only this coordinator writes delivery state. Uncertain commits stop the process:
//! never reuse a disposable cache after an uncertain commit.

use std::path::Path;

use duckdb::{Connection, params};
use error_stack::{ResultExt as _, ensure};
use serde::Serialize;

use super::{
    Failure, Result, SinkArgs,
    delivery::{Job, Outcome},
};
use crate::subcommand::config;

type Sql<T> = core::result::Result<T, duckdb::Error>;

pub(super) struct Store {
    db: Connection,
    location: String,
    local: bool,
}

pub(super) struct Bounds {
    pub checkpoint: i64,
    pub frontier: i64,
}

impl Bounds {
    fn from_row(row: &duckdb::Row<'_>) -> Sql<Option<Self>> {
        let count: i64 = row.get(0)?;
        let checkpoint = row.get(1)?;
        let frontier = row.get(2)?;
        Ok(
            (count == 1 && checkpoint >= 0 && checkpoint <= frontier).then_some(Self {
                checkpoint,
                frontier,
            }),
        )
    }
}

pub(super) struct Import {
    pub position: i64,
    pub count: i64,
}

#[derive(Serialize)]
pub(super) struct Stats {
    pub outstanding: i64,
    pub failed: i64,
    pub deferred: i64,
    pub recovering: i64,
    pub oldest_ms: Option<i64>,
    pub next_retry_ms: Option<i64>,
}

impl Store {
    pub(super) fn open(args: &SinkArgs) -> Result<Self> {
        let local = args.catalog != Path::new("postgres:");
        let location = if local {
            let path = args
                .catalog
                .canonicalize()
                .change_context(Failure("missing catalog"))?;
            let Some(name) = path.to_str() else {
                return Err(Failure("non-UTF8 catalog path").into());
            };
            name.to_owned()
        } else {
            "postgres:".to_owned()
        };
        let db =
            Connection::open_in_memory().change_context(Failure("cannot open embedded DuckDB"))?;
        config::configure_storage(&db)
            .change_context(Failure("cannot configure object storage"))?;
        let store = Self {
            db,
            local,
            location: format!("ducklake:{location}"),
        };
        store
            .initialize(args)
            .change_context(Failure("cannot initialize sink catalog"))?;
        let checkpoint = store.bounds()?.checkpoint;
        tracing::info!(checkpoint, local, "recovered delivery state");
        Ok(store)
    }

    fn attach(&self) -> Sql<()> {
        self.db
            .execute("ATTACH ? AS lake", params![self.location])?;
        self.db.execute_batch("USE lake")
    }

    fn initialize(&self, args: &SinkArgs) -> Sql<()> {
        let db = &self.db;
        db.execute_batch("SET threads = 4; SET preserve_insertion_order = false;")?;
        self.attach()?;
        db.execute_batch(include_str!("sql/dbt/functions.sql"))?;
        db.execute("SET VARIABLE instance = ?", [&args.instance])?;
        db.execute("SET VARIABLE web = ?", [args.web.to_string()])?;
        db.execute("SET VARIABLE actor = ?", [args.actor.to_string()])?;
        db.execute(
            "SET VARIABLE wave_size = ?",
            [i64::from(args.batch_size) * i64::from(args.concurrency)],
        )?;
        db.execute_batch(include_str!("sql/dbt/source.sql"))?;
        db.execute_batch(
            "SELECT CASE WHEN count(*) = 1 AND bool_and(instance = getvariable('instance'))
                           THEN true ELSE error('wrong source instance') END FROM input_stream;",
        )?;
        self.initialize_snapshots(args.archive_missing)
    }

    fn initialize_snapshots(&self, archive_missing: bool) -> Sql<()> {
        self.db
            .execute("SET VARIABLE archive_missing = ?", [archive_missing])?;
        let tables: i64 = self.db.query_row(
            "SELECT count(*) FROM information_schema.tables
             WHERE table_catalog='lake' AND table_schema='delivery'
             AND table_name IN ('checkpoint', 'entities', 'links')",
            [],
            |row| row.get(0),
        )?;
        match tables {
            0 => {
                self.db
                    .execute_batch(include_str!("sql/dbt/checkpoint.sql"))?;
                self.mutate_work(include_str!("sql/dbt/state.sql"))?;
                self.db.execute_batch("COMMIT;")?;
            }
            3 => {}
            _ => {
                return self.db.execute_batch(
                    "SELECT error('incomplete snapshot delivery schema; restore from backup')",
                );
            }
        }
        // Schema settings require committed tables. Keep even single-row waves partitioned.
        self.db.execute_batch(
            "CALL lake.set_option('data_inlining_row_limit', 0, schema => 'delivery');",
        )?;
        self.db.execute_batch(include_str!("sql/dbt/views.sql"))
    }

    // DuckLake writes must target the underlying tables within one fenced transaction.
    fn mutate_work(&self, sql: &str) -> Sql<()> {
        for table in ["delivery.entities", "delivery.links"] {
            self.db
                .execute_batch(&sql.replace("delivery.work", table))?;
        }
        Ok(())
    }

    pub(super) fn maintain(&self) -> Sql<()> {
        for table in ["entities", "links"] {
            let (small, deletes): (i64, i64) = self.db.query_row(
                "SELECT count(*) FILTER (WHERE data_file_size_bytes < 16777216), \
                 count(delete_file)
                 FROM ducklake_list_files('lake', ?, schema => 'delivery')",
                [table],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            if deletes > 0 {
                self.db.execute_batch(&format!(
                    "CALL ducklake_rewrite_data_files('lake', '{table}', schema => 'delivery',
                     delete_threshold => 0.5, max_compacted_files => 64);"
                ))?;
            }
            if small >= 32 {
                self.db.execute_batch(&format!(
                    "CALL ducklake_merge_adjacent_files('lake', '{table}', schema => 'delivery',
                     max_file_size => 16777216, max_compacted_files => 64);"
                ))?;
            }
        }
        Ok(())
    }

    fn write(&self, mutate: impl FnOnce() -> Sql<()>) -> Sql<()> {
        self.db.execute_batch(include_str!("sql/fence.sql"))?;
        mutate()?;
        self.db.execute_batch("COMMIT;")
    }

    pub(super) fn take_over(&self) -> Sql<()> {
        self.db.execute_batch(
            "SET VARIABLE writer = uuid();
             UPDATE delivery.checkpoint SET writer = getvariable('writer');",
        )
    }

    pub(super) fn restore(&self) -> Sql<()> {
        self.db.execute_batch(
            "CREATE TEMP TABLE queue AS
             SELECT generation, ordinal, operation_id, action, entity_uuid, left_uuid, right_uuid,
                    status, due_ms, imported_at FROM dbt_work;
             CREATE TEMP TABLE confirmed AS SELECT * FROM dbt_heads;",
        )
    }

    pub(super) fn idle(&self) -> Sql<()> {
        if self.local {
            self.db.execute_batch("USE memory; DETACH lake;")?;
        }
        Ok(())
    }

    pub(super) fn resume(&self) -> Sql<bool> {
        if self.local
            && let Err(error) = self.attach()
        {
            // File-backed DuckLake has one process at a time. Let an active
            // producer finish rather than failing the watcher or opening read-only.
            if error.to_string().contains("Could not set lock") {
                return Ok(false);
            }
            return Err(error);
        }
        Ok(true)
    }

    pub(super) fn bounds(&self) -> Result<Bounds> {
        let error = Failure("cannot read publication frontier");
        let bounds = self
            .db
            .query_row(
                "SELECT count(*), coalesce(min(c.generation), -1), coalesce(min(s.generation), -1)
                 FROM input_stream AS s CROSS JOIN delivery.checkpoint AS c
                 WHERE s.instance = getvariable('instance') AND c.instance = s.instance
                 AND c.web = getvariable('web')::UUID AND c.actor = getvariable('actor')::UUID",
                [],
                Bounds::from_row,
            )
            .change_context(error)?;
        bounds.ok_or_else(|| Failure("wrong destination or regressed publication frontier").into())
    }

    pub(super) fn import(&self, checkpoint: i64, frontier: i64) -> Sql<Import> {
        let generation: i64 = self.db.query_row(
            "SELECT min(generation) FROM input_publications
                 WHERE generation > ? AND generation <= ?",
            [checkpoint, frontier],
            |row| row.get(0),
        )?;
        self.db
            .execute("SET VARIABLE next_generation = ?", [generation])?;
        self.db.execute_batch(include_str!("sql/fence.sql"))?;
        self.db.execute(
            concat!(
                "CREATE OR REPLACE TEMP TABLE published_tables AS ",
                include_str!("sql/dbt/tables.sql")
            ),
            [generation],
        )?;
        self.db.execute_batch(include_str!("sql/dbt/import.sql"))?;
        self.db.execute_batch(
            "INSERT INTO queue
            SELECT generation, ordinal, operation_id, action, entity_uuid, left_uuid, right_uuid,
                   'pending', NULL, current_timestamp FROM incoming; DROP TABLE incoming;",
        )?;
        self.db.query_row(
            "SELECT count(*) FROM queue WHERE generation = ?",
            [generation],
            |row| {
                Ok(Import {
                    position: generation,
                    count: row.get(0)?,
                })
            },
        )
    }

    pub(super) fn requeue(&self, id: &str) -> Result<()> {
        let db = &self.db;
        let exists: i64 = db
            .query_row(
                "SELECT count(*) FROM dbt_work WHERE operation_id = ? AND status = 'failed'",
                [id],
                |row| row.get(0),
            )
            .change_context(Failure("cannot inspect failed operation"))?;
        ensure!(exists == 1, Failure("expected one failed operation"));
        let error = Failure("cannot requeue operation");
        db.execute("SET VARIABLE requeue_id = ?", [id])
            .change_context(error)?;
        self.write(|| {
            self.mutate_work(
                "UPDATE delivery.work SET status = 'pending', attempts = 0, due_ms = NULL,
                 reason = 'manual_requeue'
                 WHERE operation_id = getvariable('requeue_id') AND status = 'failed'",
            )
        })
        .change_context(error)?;
        Ok(())
    }

    pub(super) fn stats(&self) -> Sql<Stats> {
        self.db.query_row(
            "SELECT count(*), count(*) FILTER (status = 'failed'),
              count(*) FILTER (due_ms > epoch_ms(current_timestamp)),
              count(*) FILTER (status = 'sending'),
              epoch_ms(current_timestamp) - epoch_ms(min(imported_at)),
              min(due_ms) FILTER (WHERE due_ms > getvariable('last_schedule_ms')) FROM queue",
            [],
            |row| {
                Ok(Stats {
                    outstanding: row.get(0)?,
                    failed: row.get(1)?,
                    deferred: row.get(2)?,
                    recovering: row.get(3)?,
                    oldest_ms: row.get(4)?,
                    next_retry_ms: row.get(5)?,
                })
            },
        )
    }

    pub(super) fn claim(&self) -> Sql<Vec<Job>> {
        self.db.execute_batch(concat!(
            "SET VARIABLE last_schedule_ms = epoch_ms(now());
            CREATE OR REPLACE TEMP TABLE ready AS ",
            include_str!("sql/ready.sql")
        ))?;
        if !self.db.query_row("SELECT EXISTS (FROM ready)", [], |row| {
            row.get::<_, bool>(0)
        })? {
            return Ok(Vec::new());
        }
        let mut statement = self.db.prepare(include_str!("sql/jobs.sql"))?;
        let jobs = statement
            .query_map([], |row| {
                Ok(Job {
                    key: row.get(0)?,
                    action: row.get(1)?,
                    uuid: row.get(2)?,
                    entity_type: row.get(3)?,
                    left: row.get(4)?,
                    right: row.get(5)?,
                    properties: row.get(6)?,
                    decision: row.get(7)?,
                    watermark: row.get(8)?,
                    attempts: row.get(9)?,
                    status: row.get(10)?,
                    reason: row.get(11)?,
                })
            })?
            .collect::<Sql<Vec<_>>>()?;
        if !jobs.is_empty() {
            self.write(|| {
                self.mutate_work(
                    "UPDATE delivery.work SET status = 'sending', attempts = attempts + 1,
                     claimed_at = current_timestamp
                     WHERE status IN ('pending', 'retry', 'sending')
                     AND operation_id IN (SELECT operation_id FROM ready);",
                )
            })?;
        }
        Ok(jobs)
    }

    pub(super) fn finish(&self, results: &[Outcome]) -> Result<()> {
        let error = Failure("cannot persist delivery outcomes");
        let json = serde_json::to_string(results).change_context(error)?;
        self.db
            .execute(
                "CREATE OR REPLACE TEMP TABLE results AS SELECT unnest(from_json(?,
          '[{\"operation_id\":\"VARCHAR\",\"status\":\"VARCHAR\",\"outcome\":\"VARCHAR\",\"\
                 delay_ms\":\"BIGINT\",\"edition_id\":\"UUID\",\"decision_start\":\"TIMESTAMPTZ\"\
                 }]'), recursive := true)",
                params![json],
            )
            .change_context(error)?;
        let complete: bool = self.db.query_row("SELECT NOT EXISTS (
            (SELECT operation_id FROM ready EXCEPT ALL SELECT operation_id FROM results)
            UNION ALL (SELECT operation_id FROM results EXCEPT ALL SELECT operation_id FROM ready))", [], |row| row.get(0)).change_context(error)?;
        ensure!(complete, Failure("incomplete or duplicate worker outcomes"));
        self.write(|| {
            self.db.execute_batch(include_str!("sql/acknowledge.sql"))?;
            // Initial loads have no previous heads. Keep delivered files off their read path.
            if self.db.query_row(
                "SELECT EXISTS (FROM acknowledged WHERE replaces_head)",
                [],
                |row| row.get::<_, bool>(0),
            )? {
                self.mutate_work(
                    "DELETE FROM delivery.work WHERE status = 'delivered'
                         AND entity_uuid IN (SELECT entity_uuid FROM acknowledged WHERE \
                     replaces_head);",
                )?;
            }
            self.mutate_work(include_str!("sql/dbt/finish.sql"))
        })
        .change_context(error)?;
        self.db
            .execute_batch(include_str!("sql/refresh.sql"))
            .change_context(error)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use clap::Parser as _;
    use duckdb::{Connection, params};

    use super::Store;
    use crate::{args::Args, subcommand::Subcommand};

    #[test]
    fn restart_after_import_and_unacknowledged_claim() {
        let directory = tempfile::tempdir().expect("should create a private test directory");
        let catalog = directory.path().join("queue.ducklake");
        let db = Connection::open_in_memory().expect("should open DuckDB");
        db.execute(
            "ATTACH ? AS lake",
            params![format!("ducklake:{}", catalog.display())],
        )
        .expect("should attach a disposable catalog");
        db.execute_batch(concat!(
            "USE lake; SET VARIABLE instance = 'demo';",
            "CREATE TEMP TABLE changes(ordinal BIGINT, action VARCHAR, id VARCHAR, kind VARCHAR,
                label VARCHAR, src VARCHAR, dst VARCHAR, at_time VARCHAR);
             INSERT INTO changes VALUES (1,'upsert_entity','1','person','Alice',NULL,NULL,NULL);",
            include_str!("../../../sink/tests/fixture.sql"),
            include_str!("../../../sink/tests/projection.sql"),
        ))
        .expect("should publish one operation");
        drop(db);
        let args = Args::try_parse_from([
            "hash-integrations",
            "sink",
            "--dbt-snapshots",
            "--instance",
            "demo",
            "--catalog",
            catalog.to_str().expect("should have a UTF-8 path"),
            "--web",
            "97d391c3-2d12-4e27-a330-a59b7002287d",
            "--actor",
            "53a1a0b6-604a-4c1e-bd65-af89acda71ca",
        ])
        .expect("should parse the sink options");
        let Subcommand::Sink(args) = args.subcommand else {
            unreachable!()
        };
        let store = Store::open(&args).expect("should open the sink");
        store.take_over().expect("should fence the writer");
        store.restore().expect("should initialize the cache");
        let version = store.bounds().expect("should have a publication").frontier;
        assert_eq!(
            store
                .import(0, version)
                .expect("should import the publication")
                .count,
            1
        );
        drop(store);

        // Restart first without a claim, then with the claim but no acknowledgement.
        for status in ["pending", "sending"] {
            let reopened = Store::open(&args).expect("should reopen the sink");
            reopened.take_over().expect("should replace the writer");
            reopened.restore().expect("should rebuild the cache");
            assert_eq!(
                reopened
                    .bounds()
                    .expect("should read the checkpoint")
                    .checkpoint,
                version
            );
            let ready = reopened.claim().expect("should reclaim outstanding work");
            assert_eq!(ready.len(), 1);
            assert_eq!(ready[0].status, status);
        }
    }

    #[test]
    fn maintenance_compacts_status_partitions_without_losing_pending_links() {
        let directory = tempfile::tempdir().expect("should create a private test directory");
        let store = Store {
            db: Connection::open_in_memory().expect("should open DuckDB"),
            location: format!(
                "ducklake:{}",
                directory.path().join("graph.ducklake").display()
            ),
            local: true,
        };
        store.attach().expect("should create a disposable catalog");
        store
            .db
            .execute_batch(
                "SET VARIABLE instance = 'demo'; SET VARIABLE web = uuid(); SET VARIABLE actor = \
                 uuid();",
            )
            .expect("should bind destination");
        store
            .initialize_snapshots(false)
            .expect("should initialize partitioned tables");
        for generation in 1..=36 {
            store
                .db
                .execute(
                    "INSERT INTO delivery.links BY NAME
                 SELECT ? AS generation, i AS ordinal, uuid()::VARCHAR AS operation_id,
                    'upsert_link' AS action, uuid() AS entity_uuid, 'link' AS entity_type,
                    uuid() AS left_uuid, uuid() AS right_uuid, '{}'::JSON AS properties,
                    'digest' AS digest, 'pending' AS status, 0 AS attempts, now() AS imported_at
                 FROM range(4) AS rows(i)",
                    [generation],
                )
                .expect("should write one pending file");
            store
                .db
                .execute(
                    "UPDATE delivery.links SET status = 'sending'
                 WHERE status = 'pending' AND generation = ? AND ordinal < 3",
                    [generation],
                )
                .expect("should claim three links");
            store
                .db
                .execute_batch(
                    "UPDATE delivery.links SET status = 'delivered', properties = NULL,
                    edition_id = uuid(), watermark = now() WHERE status = 'sending';",
                )
                .expect("should move confirmed links out of pending");
        }
        let files = || {
            store
                .db
                .query_row(
                    "SELECT count(*) FILTER (WHERE contains(data_file, '/status=pending/')),
                        count(*) FILTER (WHERE contains(data_file, '/status=delivered/')),
                        count(delete_file)
                 FROM ducklake_list_files('lake', 'links', schema => 'delivery')",
                    [],
                    |row| {
                        Ok((
                            row.get::<_, i64>(0)?,
                            row.get::<_, i64>(1)?,
                            row.get::<_, i64>(2)?,
                        ))
                    },
                )
                .expect("should read active files")
        };
        let (pending, delivered, deletes) = files();
        assert_eq!((pending, delivered), (36, 36));
        assert!(deletes > 0);
        store.maintain().expect("should compact fragmented files");
        let (pending, delivered, deletes) = files();
        assert!((1..36).contains(&pending));
        assert!((1..36).contains(&delivered));
        assert_eq!(deletes, 0);
        store
            .restore()
            .expect("should rebuild caches after compaction");
        let counts: (i64, i64) = store
            .db
            .query_row(
                "SELECT (SELECT count(*) FROM queue), (SELECT count(*) FROM confirmed)",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .expect("should count pending and confirmed links");
        assert_eq!(counts, (36, 108));
    }
}
