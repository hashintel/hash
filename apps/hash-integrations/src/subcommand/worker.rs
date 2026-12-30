//! The Temporal worker that takes the run of an integration through its steps.
//!
//! Temporal decides which step is next and when one is tried again. What a step does, and
//! everything it reads and writes in the bucket, is `hash-integrations-run`: the worker only
//! hands a step to its [`Runner`].
#![expect(
    clippy::future_not_send,
    clippy::needless_pass_by_ref_mut,
    clippy::same_name_method,
    reason = "the macros of the Temporal SDK set the signatures, and its worker is not `Send`"
)]

use alloc::sync::Arc;
use core::time::Duration;
use std::path::PathBuf;

use error_stack::{Report, ResultExt as _};
use hash_integrations_run::{RunRequest, Runner, Step, StepError};
use temporalio_client::{Client, ClientOptions, Connection, ConnectionOptions};
use temporalio_sdk::{
    ActivityOptions, ApplicationFailure, Runtime, Worker, WorkerOptions, WorkflowContext,
    WorkflowResult,
    activities::{ActivityContext, ActivityError, activities},
    runtime::RuntimeOptions,
    workflows::{workflow, workflow_methods},
};
use tokio::{task::JoinSet, time::interval};
use url::Url;

/// The task queue that the worker takes its work from.
const TASK_QUEUE: &str = "integration-run";
/// How long a step may take.
const STEP_LIMIT: Duration = Duration::from_hours(12);
/// How long Temporal waits for a sign of life from a step before it gives the step to a worker
/// again.
const HEARTBEAT: Duration = Duration::from_secs(30);

#[derive(Debug, clap::Args)]
pub struct WorkerArgs {
    /// The host of the Temporal server.
    #[arg(
        long,
        env = "HASH_TEMPORAL_SERVER_HOST",
        default_value = "http://localhost"
    )]
    temporal_host: String,

    /// The port of the Temporal server.
    #[arg(long, env = "HASH_TEMPORAL_SERVER_PORT", default_value_t = 7233)]
    temporal_port: u16,

    /// The bucket that holds the files of every integration, as an `s3://bucket/prefix` URI.
    #[arg(long, env = "HASH_INTEGRATIONS_BUCKET")]
    bucket: String,

    /// The folder of the sources, which holds the source files of every vendor.
    #[arg(long, env = "HASH_INTEGRATIONS_SOURCES")]
    sources: PathBuf,

    /// The program that collects a vendor, and its arguments. It runs in the folder of the
    /// sources.
    #[arg(last = true, required = true)]
    collect: Vec<String>,
}

/// Reports why the worker did not run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, derive_more::Display, derive_more::Error)]
pub enum WorkerError {
    #[display("the Temporal server could not be reached")]
    Connection,
    #[display("the worker could not be set up")]
    Setup,
    #[display("the worker stopped with an error")]
    Stopped,
}

/// Takes a run through its steps, one after another.
///
/// Started with the integration's ID as its workflow ID, Temporal starts no second workflow of an
/// integration while one is open. A workflow that is started again with the same request goes on
/// with that run.
#[workflow]
#[derive(Default)]
pub struct IntegrationRun;

#[workflow_methods]
impl IntegrationRun {
    #[run]
    pub async fn run(ctx: &mut WorkflowContext<Self>, run: RunRequest) -> WorkflowResult<()> {
        for step in Step::all() {
            let options = ActivityOptions::with_start_to_close_timeout(STEP_LIMIT)
                .heartbeat_timeout(HEARTBEAT)
                .summary(step.to_string())
                .build();
            ctx.execute_activity(Steps::step, (run.clone(), step), options)
                .await?;
        }
        Ok(())
    }
}

/// The steps as Temporal calls them.
struct Steps {
    runner: Runner,
}

#[activities]
impl Steps {
    #[activity]
    async fn step(
        self: Arc<Self>,
        ctx: ActivityContext,
        (run, step): (RunRequest, Step),
    ) -> Result<(), ActivityError> {
        // Temporal learns that a worker died when the signs of life stop. Without them it would
        // wait for the time limit of the step. Dropping the set stops the task.
        let mut signs = JoinSet::new();
        signs.spawn(async move {
            let mut every = interval(HEARTBEAT / 3);
            loop {
                every.tick().await;
                // A sign that does not arrive is made up for by the next one.
                let _: Result<(), _> = ctx.record_heartbeat(()).await;
            }
        });
        self.runner.step(&run, step).await.map_err(|report| {
            let failure = match report.current_context() {
                StepError::Retryable => ApplicationFailure::new(format!("{report:?}")),
                StepError::Stopped => ApplicationFailure::non_retryable(format!("{report:?}")),
            };
            failure.into()
        })
    }
}

/// Takes work from Temporal until the process is stopped.
///
/// # Errors
///
/// - [`WorkerError::Connection`] if the Temporal server cannot be reached
/// - [`WorkerError::Setup`] if the worker cannot be set up
/// - [`WorkerError::Stopped`] if the worker stopped with an error
pub async fn worker(args: WorkerArgs) -> Result<(), Report<WorkerError>> {
    let address = Url::parse(&format!("{}:{}", args.temporal_host, args.temporal_port))
        .change_context(WorkerError::Connection)?;
    let connection = Connection::connect(ConnectionOptions::new(address).build())
        .await
        .change_context(WorkerError::Connection)?;
    let client = Client::new(connection, ClientOptions::new("HASH").build())
        .change_context(WorkerError::Connection)?;

    let mut collect = args.collect.into_iter();
    let program = collect
        .next()
        .ok_or_else(|| Report::new(WorkerError::Setup))?;
    let runner = Runner::new(args.bucket, args.sources, program, collect.collect());

    let runtime = Runtime::from_current_tokio(RuntimeOptions::default())
        .change_context(WorkerError::Setup)?;
    let options = WorkerOptions::new(TASK_QUEUE)
        .register_workflow::<IntegrationRun>()
        .change_context(WorkerError::Setup)?
        .register_activities(Steps { runner })
        .build();
    Worker::new(&runtime, client, options)
        .change_context(WorkerError::Setup)?
        .run()
        .await
        .change_context(WorkerError::Stopped)
}
