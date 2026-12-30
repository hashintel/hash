mod completions;
mod worker;

use error_stack::Report;

pub use self::{
    completions::{CompletionsArgs, completions},
    worker::{WorkerArgs, WorkerError, worker},
};

/// Subcommand for the program.
#[derive(Debug, clap::Subcommand)]
pub enum Subcommand {
    /// Generate a completion script for the given shell and outputs it to stdout.
    Completions(Box<CompletionsArgs>),
    /// Take the runs of integrations through their stages, as a Temporal worker.
    Worker(Box<WorkerArgs>),
}

impl Subcommand {
    #[expect(
        clippy::future_not_send,
        reason = "the worker of the Temporal SDK is not `Send`"
    )]
    pub(crate) async fn execute(self) -> Result<(), Report<WorkerError>> {
        match self {
            Self::Completions(args) => {
                completions(&args);
                Ok(())
            }
            Self::Worker(args) => worker(*args).await,
        }
    }
}
