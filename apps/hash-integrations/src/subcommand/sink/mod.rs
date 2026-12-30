//! Continuous delivery of published dbt Gold snapshots.

mod delivery;
mod graph;
mod lock;
mod request;
mod store;
#[cfg(test)]
mod tests;

use alloc::collections::BTreeMap;
use core::time::Duration;
use std::{
    io::{self, Write as _},
    path::PathBuf,
    time::Instant,
};

use error_stack::{Report, ResultExt as _, ensure};
use serde::Serialize;
use tokio::{
    task::{JoinSet, block_in_place},
    time::sleep,
};
use type_system::principal::{actor::ActorEntityUuid, actor_group::WebId};
use uuid::Uuid;

use self::{
    delivery::{Job, Outcome, Worker},
    graph::Graph,
    lock::Writer,
    store::{Bounds, Import, Stats, Store},
};

#[derive(Clone, Copy, Debug, derive_more::Display, derive_more::Error)]
#[display("{_0}")]
pub(super) struct Failure(#[error(not(source))] &'static str);
type Result<T> = core::result::Result<T, Report<Failure>>;

#[derive(Debug, clap::Args)]
#[expect(
    clippy::struct_excessive_bools,
    reason = "CLI switches are parsed by clap"
)]
pub struct SinkArgs {
    /// Existing local `DuckLake` catalog or postgres: for shared storage.
    #[arg(long)]
    catalog: PathBuf,
    #[arg(long)]
    instance: String,
    /// Consume versions in `hash_projection.publications` in order.
    #[arg(long, required = true)]
    dbt_snapshots: bool,
    /// Archive previously projected identities missing from a complete dbt snapshot.
    #[arg(long)]
    archive_missing: bool,
    #[arg(long, env = "HASH_WEB_ID")]
    web: Uuid,
    #[arg(long, env = "HASH_ACTOR_ID")]
    actor: Uuid,
    #[arg(long, env = "HASH_GRAPH_HTTP_PORT", default_value_t = 4000)]
    port: u16,
    /// Continue watching for new publications (the default).
    #[arg(long, conflicts_with_all = ["drain", "requeue"])]
    watch: bool,
    /// Import through the initial frontier, finish ready work and exit. Fail if unresolved.
    #[arg(long, conflicts_with = "requeue")]
    drain: bool,
    /// Reset exactly one failed operation and exit without contacting Graph.
    #[arg(long)]
    requeue: Option<String>,
    #[arg(long, default_value_t = 1000, value_parser = clap::value_parser!(u64).range(10..=3600000))]
    poll_ms: u64,
    #[arg(long, default_value_t = 50, value_parser = clap::value_parser!(u32).range(1..=100))]
    batch_size: u32,
    #[arg(long, default_value_t = 4, value_parser = clap::value_parser!(u32).range(1..=64))]
    concurrency: u32,
    #[arg(long, default_value_t = 8, value_parser = clap::value_parser!(u32).range(1..=1000))]
    max_attempts: u32,
    #[arg(long, default_value_t = 1000, value_parser = clap::value_parser!(u64).range(2..=300000))]
    retry_ms: u64,
    #[arg(long, default_value_t = 30, value_parser = clap::value_parser!(u64).range(1..=300))]
    timeout_seconds: u64,
}

async fn shutdown() -> io::Result<()> {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate())?;
        tokio::select! { result = tokio::signal::ctrl_c() => result, _ = term.recv() => Ok(()) }
    }
    #[cfg(not(unix))]
    tokio::signal::ctrl_c().await
}

#[derive(Default)]
struct Progress {
    confirmed: usize,
    waves: u64,
    counts: BTreeMap<&'static str, u64>,
}

impl Progress {
    fn record(&mut self, checkpoint: i64, started: Instant, results: &[Outcome]) {
        self.waves += 1;
        let mut successes = 0;
        for item in results {
            *self.counts.entry(item.reason).or_default() += 1;
            if item.status == "confirmed" {
                successes += 1;
                tracing::debug!(
                    operation_id = item.operation_id,
                    outcome = item.reason,
                    "confirmed operation"
                );
            } else {
                tracing::warn!(
                    operation_id = item.operation_id,
                    status = item.status,
                    reason = item.reason,
                    "unconfirmed operation"
                );
            }
        }
        self.confirmed += successes;
        tracing::info!(
            checkpoint,
            waves = self.waves,
            selected = results.len(),
            successes,
            elapsed_ms = started.elapsed().as_millis(),
            "completed delivery wave"
        );
    }
}

#[derive(Serialize)]
struct Summary<'a> {
    instance: &'a str,
    checkpoint: i64,
    imported: i64,
    frontier: i64,
    confirmed: usize,
    waves: u64,
    queue: &'a Stats,
    outcomes: BTreeMap<&'static str, u64>,
    stopping: bool,
}

impl SinkArgs {
    // Without a publication or retry deadline, nothing can change the ready set.
    // Poll only the singleton frontier, not the queue or acknowledged heads.
    #[expect(
        clippy::needless_pass_by_ref_mut,
        reason = "DuckDB Connection is Send but not Sync; hold an exclusive borrow across await"
    )]
    async fn wait_for_work(
        &self,
        store: &mut Store,
        lock: &Writer,
        checkpoint: i64,
    ) -> Result<i64> {
        let sql = Failure("polling DuckLake failed");
        let backlog = block_in_place(|| store.stats()).change_context(sql)?;
        tracing::info!(
            checkpoint,
            outstanding = backlog.outstanding,
            failed = backlog.failed,
            deferred = backlog.deferred,
            oldest_ms = backlog.oldest_ms,
            "waiting for publication or retry"
        );
        loop {
            block_in_place(|| store.idle()).change_context(sql)?;
            loop {
                sleep(Duration::from_millis(self.poll_ms)).await;
                lock.check().await?;
                if block_in_place(|| store.resume()).change_context(sql)? {
                    break;
                }
            }
            let Bounds {
                checkpoint: persisted,
                frontier: latest,
            } = block_in_place(|| store.bounds())?;
            ensure!(
                persisted == checkpoint,
                Failure("checkpoint changed under writer lock")
            );
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .change_context(Failure("invalid system clock"))?
                .as_millis();
            if latest > checkpoint
                || backlog
                    .next_retry_ms
                    .is_some_and(|due| now >= u128::from(due.unsigned_abs()))
            {
                return Ok(latest);
            }
        }
    }

    async fn dispatch(&self, worker: &Worker, jobs: Vec<Job>) -> Result<Vec<Outcome>> {
        let mut tasks = JoinSet::new();
        let mut results = Vec::with_capacity(jobs.len());
        let mut batches: Vec<Vec<Job>> = Vec::new();
        for job in jobs {
            if job.reason.as_deref() == Some("isolate_batch") {
                batches.push(vec![job]);
            } else if let Some(batch) = batches.last_mut().filter(|batch| {
                batch.len() < self.batch_size as usize
                    && batch
                        .first()
                        .is_none_or(|first| first.reason.as_deref() != Some("isolate_batch"))
            }) {
                batch.push(job);
            } else {
                batches.push(vec![job]);
            }
        }
        let mut batches = batches.into_iter();
        loop {
            while tasks.len() < self.concurrency as usize {
                let Some(batch) = batches.next() else { break };
                let worker = worker.clone();
                tasks.spawn(async move { worker.run(batch).await });
            }
            let Some(result) = tasks.join_next().await else {
                break;
            };
            results.extend(result.change_context(Failure("delivery task failed"))?);
        }
        Ok(results)
    }

    fn worker(&self) -> Result<Worker> {
        let actor = ActorEntityUuid::new(self.actor);
        Ok(Worker {
            graph: Graph::new(self.port, actor)
                .map_err(|_error| Failure("set HASH_SERVICE_SECRET for local Graph access"))?,
            actor,
            web: WebId::new(self.web),
            instance: self.instance.clone(),
            max_attempts: self.max_attempts,
            retry_ms: self.retry_ms,
            timeout: Duration::from_secs(self.timeout_seconds),
        })
    }

    pub(super) async fn execute(&self) -> Result<()> {
        ensure!(
            !self.instance.trim().is_empty() && !self.instance.contains("::"),
            Failure("invalid instance")
        );
        let lock = Writer::acquire(&self.catalog).await?;
        let store = block_in_place(|| Store::open(self))?;
        lock.check().await?;
        block_in_place(|| store.take_over())
            .change_context(Failure("cannot fence previous writer"))?;
        if let Some(id) = &self.requeue {
            lock.check().await?;
            block_in_place(|| store.requeue(id))?;
            tracing::info!(operation_id = id, "requeued failed operation");
            return Ok(());
        }
        self.run(lock, store).await
    }

    async fn run(&self, lock: Writer, mut store: Store) -> Result<()> {
        let worker = self.worker()?;
        let signal = shutdown();
        tokio::pin!(signal);
        let sql = Failure("DuckLake scheduling failed");
        block_in_place(|| store.maintain()).change_context(sql)?;
        block_in_place(|| store.restore()).change_context(sql)?;
        let Bounds {
            mut checkpoint,
            mut frontier,
        } = store.bounds()?;
        let mut imported = 0_i64;
        let mut progress = Progress::default();
        let mut stopping = false;
        // On restart, finish ready work from the checkpoint before reading a newer version.
        let mut drained = false;
        let mut batches_since_maintenance = 0;
        loop {
            tokio::select! {
                biased;
                result = &mut signal => { result.change_context(Failure("shutdown signal error"))?; stopping = true; }
                () = core::future::ready(()) => {}
            }
            if stopping {
                break;
            }
            lock.check().await?;
            // A run of blocked links can create many files without a single Graph request.
            if batches_since_maintenance >= 32 {
                block_in_place(|| store.maintain()).change_context(sql)?;
                batches_since_maintenance = 0;
            }
            if checkpoint < frontier && drained {
                let Import { position, count } =
                    block_in_place(|| store.import(checkpoint, frontier))
                        .change_context(Failure("Gold import failed"))?;
                checkpoint = position;
                imported += count;
                if count > 0 {
                    batches_since_maintenance += 1;
                }
                tracing::info!(checkpoint, frontier, count, "imported publication");
            }
            let started = Instant::now();
            let jobs = block_in_place(|| store.claim()).change_context(sql)?;
            if !jobs.is_empty() {
                lock.check().await?;
                let results = tokio::select! {
                    results = self.dispatch(&worker, jobs) => results?,
                    result = lock.supervise() => return result,
                };
                lock.check().await?;
                block_in_place(|| store.finish(&results))?;
                progress.record(checkpoint, started, &results);
                drained = false;
                batches_since_maintenance += 1;
                continue;
            }
            // A missing endpoint may arrive in the next publication.
            drained = true;
            if checkpoint < frontier {
                continue;
            }
            if self.drain {
                break;
            }
            tokio::select! {
                result = &mut signal => { result.change_context(Failure("shutdown signal error"))?; stopping = true; break; }
                latest = self.wait_for_work(&mut store, &lock, checkpoint) => {
                    frontier = latest?;
                }
            }
        }
        let stats = block_in_place(|| store.stats()).change_context(sql)?;
        self.report(
            Bounds {
                checkpoint,
                frontier,
            },
            imported,
            progress,
            &stats,
            stopping,
        )
    }

    fn report(
        &self,
        Bounds {
            checkpoint,
            frontier,
        }: Bounds,
        imported: i64,
        progress: Progress,
        stats: &Stats,
        stopping: bool,
    ) -> Result<()> {
        let summary = Summary {
            instance: &self.instance,
            checkpoint,
            imported,
            frontier,
            confirmed: progress.confirmed,
            waves: progress.waves,
            queue: stats,
            outcomes: progress.counts,
            stopping,
        };
        let error = Failure("cannot write sink summary");
        let json = serde_json::to_string(&summary).change_context(error)?;
        writeln!(io::stdout(), "{json}").change_context(error)?;
        ensure!(
            !self.drain || (!stopping && stats.outstanding == 0),
            Failure("incomplete drain: inspect outstanding operations")
        );
        Ok(())
    }
}
