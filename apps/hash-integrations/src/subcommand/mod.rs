mod completions;
mod config;
mod sink;

pub use self::completions::{CompletionsArgs, completions};

/// Subcommand for the program.
#[derive(Debug, clap::Subcommand)]
pub enum Subcommand {
    /// Generate a completion script for the given shell and outputs it to stdout.
    Completions(Box<CompletionsArgs>),
    /// Watch or drain published dbt snapshots.
    Sink(Box<sink::SinkArgs>),
}

impl Subcommand {
    pub(crate) async fn execute(self) -> Result<(), Box<dyn core::error::Error + Send + Sync>> {
        match self {
            Self::Completions(args) => {
                completions(&args);
                Ok(())
            }
            Self::Sink(args) => Ok(args.execute().await?),
        }
    }
}
