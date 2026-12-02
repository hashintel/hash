mod admin_server;
mod atlas;
mod completions;
mod embedding_worker;
mod migrate;
mod reindex_cache;
mod server;
mod snapshot;
mod type_fetcher;

use core::{fmt, num::NonZero, str::FromStr, time::Duration};
use std::{sync::Once, thread::available_parallelism, time::Instant};

use clap::Parser;
use error_stack::{Report, ResultExt as _};
use hash_telemetry::{Telemetry, TracingConfig, init_tracing};
use tokio::time::sleep;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

pub use self::{
    admin_server::{AdminServerArgs, admin_server},
    atlas::{AtlasArgs, AtlasCommand, atlas_fit, atlas_serve},
    completions::{CompletionsArgs, completions},
    embedding_worker::{EmbeddingWorkerArgs, embedding_worker},
    migrate::{MigrateArgs, migrate},
    server::{ServerArgs, server},
    snapshot::{SnapshotArgs, snapshot},
    type_fetcher::{TypeFetcherArgs, type_fetcher},
};
use crate::{
    error::{GraphError, HealthcheckError},
    subcommand::reindex_cache::{ReindexCacheArgs, reindex_cache},
};

/// Drop guard that fires the `abort` token when a server task exits unexpectedly.
///
/// "Unexpectedly" means the `shutdown` token has not been cancelled yet. This covers both
/// error returns and panics (which drop the future and thus the guard).
struct ShutdownGuard {
    name: &'static str,
    shutdown: CancellationToken,
    abort: CancellationToken,
}

impl Drop for ShutdownGuard {
    fn drop(&mut self) {
        if !self.shutdown.is_cancelled() {
            tracing::error!("{} exited unexpectedly, initiating shutdown", self.name);
            self.abort.cancel();
        }
    }
}

/// Shared tokens for coordinating server lifecycle.
///
/// - `shutdown`: signals all server components to stop gracefully.
/// - `abort`: fired when a component exits unexpectedly (crash or panic), which triggers shutdown
///   of all remaining components.
#[derive(Clone)]
pub(crate) struct ServerLifecycle {
    pub shutdown: CancellationToken,
    pub abort: CancellationToken,
    tracker: TaskTracker,
}

impl ServerLifecycle {
    pub(crate) fn new() -> Self {
        Self {
            shutdown: CancellationToken::new(),
            abort: CancellationToken::new(),
            tracker: TaskTracker::new(),
        }
    }

    /// Spawns a named server task.
    ///
    /// If the future completes while `shutdown` has not been requested, this is treated as an
    /// unexpected exit and `abort` is cancelled to trigger shutdown of all remaining components.
    /// This also fires on panics via the [`ShutdownGuard`] drop implementation.
    pub(crate) fn spawn(
        &self,
        name: &'static str,
        future: impl Future<Output = Result<(), Report<GraphError>>> + Send + 'static,
    ) {
        let shutdown = self.shutdown.clone();
        let abort = self.abort.clone();
        self.tracker.spawn(async move {
            let _guard = ShutdownGuard {
                name,
                shutdown,
                abort,
            };
            if let Err(report) = future.await {
                tracing::error!(error = ?report, "{name} failed");
            }
        });
    }

    /// Initiates graceful shutdown and waits for all tasks to drain.
    pub(crate) async fn shutdown_and_wait(&self) {
        self.shutdown.cancel();
        self.tracker.close();
        self.tracker.wait().await;
    }
}

/// Number of threads for the global worker pool used for CPU-bound work.
///
/// Parses either a fixed thread count (e.g. `4`) or a count relative to the number of available
/// CPU cores: `n` for all cores, `n/2` for half of them, `n/4` for a quarter, and so on.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum WorkerThreads {
    /// The available CPU cores divided by the given divisor (`n`, `n/2`, `n/4`, ...).
    Cores { divisor: NonZero<usize> },
    /// A fixed number of threads.
    Fixed(NonZero<usize>),
}

impl WorkerThreads {
    /// Resolves to a concrete thread count, clamped to at least one thread.
    #[expect(
        clippy::integer_division,
        reason = "Deriving a thread count from the core count is inherently lossy."
    )]
    fn resolve(self) -> NonZero<usize> {
        match self {
            Self::Fixed(threads) => threads,
            Self::Cores { divisor } => available_parallelism()
                .ok()
                .and_then(|cores| NonZero::new(cores.get() / divisor))
                .unwrap_or(NonZero::<usize>::MIN),
        }
    }
}

impl Default for WorkerThreads {
    fn default() -> Self {
        const HALF: NonZero<usize> = NonZero::new(2).expect("two should be non-zero");
        Self::Cores { divisor: HALF }
    }
}

impl fmt::Display for WorkerThreads {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match *self {
            Self::Cores { divisor } if divisor == NonZero::<usize>::MIN => fmt.write_str("n"),
            Self::Cores { divisor } => write!(fmt, "n/{divisor}"),
            Self::Fixed(threads) => write!(fmt, "{threads}"),
        }
    }
}

/// Error returned when parsing a [`WorkerThreads`] value fails.
#[derive(Debug)]
pub struct ParseWorkerThreadsError;

impl fmt::Display for ParseWorkerThreadsError {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str("expected a positive integer, `n`, or `n/<divisor>` (e.g. `4`, `n`, `n/2`)")
    }
}

impl core::error::Error for ParseWorkerThreadsError {}

impl FromStr for WorkerThreads {
    type Err = ParseWorkerThreadsError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value.strip_prefix(['n', 'N']) {
            Some("") => Ok(Self::Cores {
                divisor: NonZero::<usize>::MIN,
            }),
            Some(rest) => rest
                .strip_prefix('/')
                .and_then(|divisor| divisor.parse().ok())
                .map(|divisor| Self::Cores { divisor })
                .ok_or(ParseWorkerThreadsError),
            None => value
                .parse()
                .map(Self::Fixed)
                .map_err(|_error: core::num::ParseIntError| ParseWorkerThreadsError),
        }
    }
}

/// Shared healthcheck arguments for all server subcommands.
#[derive(Debug, Clone, Parser)]
pub(crate) struct HealthcheckArgs {
    /// Runs the healthcheck for the server.
    #[clap(long, default_value_t = false)]
    pub healthcheck: bool,

    /// Waits for the healthcheck to become healthy.
    #[clap(long, default_value_t = false, requires = "healthcheck")]
    pub wait: bool,

    /// Timeout for the wait flag in seconds.
    #[clap(long, requires = "wait")]
    pub timeout: Option<u64>,
}

/// Subcommand for the program.
#[derive(Debug, clap::Subcommand)]
pub enum Subcommand {
    /// Run the Graph webserver.
    Server(Box<ServerArgs>),
    /// Run the admin server for database management operations.
    ///
    /// In production, run this as a dedicated process separate from the main API server.
    /// For development, you can use `server --embed-admin` to embed it instead.
    AdminServer(Box<AdminServerArgs>),
    /// Run database migrations required by the Graph.
    Migrate(Box<MigrateArgs>),
    /// Run the type fetcher to request external types.
    TypeFetcher(Box<TypeFetcherArgs>),
    /// Run the SALT Atlas service.
    ///
    /// `atlas serve` serves the read API over the root's active generation. `atlas fit` runs one
    /// production generation over the live store.
    Atlas(Box<AtlasArgs>),
    /// Run the worker that starts entity embedding workflows for batches of queued entities.
    EmbeddingWorker(Box<EmbeddingWorkerArgs>),
    /// Generate a completion script for the given shell and outputs it to stdout.
    Completions(Box<CompletionsArgs>),
    /// Snapshot API for the database.
    Snapshot(Box<SnapshotArgs>),
    /// Re-indexes the cache.
    ///
    /// This is only needed if the backend was changed in an uncommon way such as schemas being
    /// updated in place. This is a rare operation and should be avoided if possible.
    ReindexCache(Box<ReindexCacheArgs>),
}

/// The subcommand runs as a closure over the initialized telemetry, which does not exist before
/// this initializes it inside the runtime.
fn block_on(
    run: impl AsyncFnOnce(&Telemetry) -> Result<(), Report<GraphError>>,
    service_name: &'static str,
    tracing_config: TracingConfig,
    worker_threads: WorkerThreads,
) -> Result<(), Report<GraphError>> {
    static THREAD_POOL: Once = Once::new();
    THREAD_POOL.call_once(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(worker_threads.resolve().get())
            .thread_name(|index| format!("rayon-{index}"))
            .build_global()
            .expect("rayon pool should be initialized exactly once");
    });

    tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to create runtime")
        .block_on(async {
            let telemetry = init_tracing(tracing_config, service_name)
                .expect("should be able to initialize telemetry");

            let result = run(&telemetry).await;
            if let Err(report) = &result {
                tracing::error!(error = ?report, "{service_name} exited with a fatal error");
            }
            result
        })
}

/// Probes a running service without initializing telemetry.
///
/// A failed probe is an expected result that the caller acts on, so it is reported only through
/// the returned error, which `main` prints to stderr before exiting with a non-zero code.
fn run_healthcheck<F, Ret>(probe: F, args: &HealthcheckArgs) -> Result<(), Report<GraphError>>
where
    F: Fn() -> Ret + Send,
    Ret: Future<Output = Result<(), Report<HealthcheckError>>> + Send,
{
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime should be created")
        .block_on(wait_healthcheck(probe, args))
        .change_context(GraphError)
}

impl Subcommand {
    /// Runs the healthcheck this invocation asks for, or returns `None` if it asks for none.
    ///
    /// Call this before initializing Sentry and before [`Self::execute`].
    pub(crate) fn healthcheck(&self) -> Option<Result<(), Report<GraphError>>> {
        match self {
            Self::Server(args) => args.healthcheck.healthcheck.then(|| {
                run_healthcheck(
                    || server::healthcheck(args.config.http_address.clone()),
                    &args.healthcheck,
                )
            }),
            Self::AdminServer(args) => args.healthcheck.healthcheck.then(|| {
                run_healthcheck(
                    || admin_server::healthcheck(args.config.address.clone()),
                    &args.healthcheck,
                )
            }),
            Self::TypeFetcher(args) => args.healthcheck.healthcheck.then(|| {
                run_healthcheck(
                    || type_fetcher::healthcheck(args.config.address.clone()),
                    &args.healthcheck,
                )
            }),
            Self::Atlas(args) => match &args.command {
                AtlasCommand::Healthcheck(healthcheck_args) => Some(run_healthcheck(
                    || atlas::healthcheck(healthcheck_args.address.clone()),
                    &HealthcheckArgs {
                        healthcheck: true,
                        wait: healthcheck_args.wait,
                        timeout: healthcheck_args.timeout,
                    },
                )),
                AtlasCommand::Serve(_) | AtlasCommand::Fit(_) => None,
            },
            Self::Migrate(_)
            | Self::EmbeddingWorker(_)
            | Self::Completions(_)
            | Self::Snapshot(_)
            | Self::ReindexCache(_) => None,
        }
    }

    pub(crate) fn execute(
        self,
        tracing_config: TracingConfig,
        worker_threads: WorkerThreads,
    ) -> Result<(), Report<GraphError>> {
        match self {
            Self::Server(args) => block_on(
                async |telemetry| server(*args, telemetry).await,
                "Graph API",
                tracing_config,
                worker_threads,
            ),
            Self::AdminServer(args) => block_on(
                async |telemetry| admin_server(*args, telemetry).await,
                "Graph Admin API",
                tracing_config,
                worker_threads,
            ),
            Self::Migrate(args) => block_on(
                async |_telemetry| migrate(*args).await,
                "Graph Migrations",
                tracing_config,
                worker_threads,
            ),
            Self::TypeFetcher(args) => block_on(
                async |_telemetry| type_fetcher(*args).await,
                "Type Fetcher",
                tracing_config,
                worker_threads,
            ),
            Self::Atlas(args) => match args.command {
                AtlasCommand::Serve(serve_args) => block_on(
                    async |telemetry| atlas_serve(*serve_args, telemetry).await,
                    "Atlas",
                    tracing_config,
                    worker_threads,
                ),
                AtlasCommand::Fit(fit_args) => block_on(
                    async |_telemetry| atlas_fit(*fit_args).await,
                    "Atlas",
                    tracing_config,
                    worker_threads,
                ),
                AtlasCommand::Healthcheck(_) => {
                    unreachable!("healthchecks should run through `Subcommand::healthcheck`")
                }
            },
            Self::EmbeddingWorker(args) => block_on(
                async |_telemetry| embedding_worker(*args).await,
                "Embedding Worker",
                tracing_config,
                worker_threads,
            ),
            Self::Completions(ref args) => {
                completions(args);
                Ok(())
            }
            Self::Snapshot(args) => block_on(
                async |_telemetry| snapshot(*args).await,
                "Graph Snapshot",
                tracing_config,
                worker_threads,
            ),
            Self::ReindexCache(args) => block_on(
                async |_telemetry| reindex_cache(*args).await,
                "Graph Indexer",
                tracing_config,
                worker_threads,
            ),
        }
    }
}

pub async fn wait_healthcheck<F, Ret>(
    func: F,
    args: &HealthcheckArgs,
) -> Result<(), Report<HealthcheckError>>
where
    F: Fn() -> Ret + Send,
    Ret: Future<Output = Result<(), Report<HealthcheckError>>> + Send,
{
    let expected_end_time = args
        .timeout
        .map(|timeout| Instant::now() + Duration::from_secs(timeout));

    loop {
        let Err(report) = func().await else {
            return Ok(());
        };
        if !args.wait {
            return Err(report);
        }
        if let Some(end_time) = expected_end_time
            && Instant::now() > end_time
        {
            return Err(report.change_context(HealthcheckError::Timeout));
        }
        sleep(Duration::from_secs(1)).await;
    }
}
