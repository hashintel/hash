mod completions;
mod deliver;

pub use self::completions::{CompletionsArgs, completions};

/// Subcommand for the program.
#[derive(Debug, clap::Subcommand)]
pub enum Subcommand {
    /// Generate a completion script for the given shell and outputs it to stdout.
    Completions(Box<CompletionsArgs>),
    /// Reconcile a published `DuckLake` gold snapshot with a local HASH Graph.
    Deliver(Box<deliver::DeliverArgs>),
}

impl Subcommand {
    pub(crate) async fn execute(self) -> Result<(), Box<dyn core::error::Error + Send + Sync>> {
        match self {
            Self::Completions(args) => {
                completions(&args);
                Ok(())
            }
            Self::Deliver(args) => args.execute().await,
        }
    }
}
