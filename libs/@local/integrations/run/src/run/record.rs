use alloc::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use time::OffsetDateTime;

use super::RunId;
use crate::storage::Integration;

/// What a run works with and which of its stages finished, stored as `runs/{run}/run.json`.
///
/// It is what a run continues from: a stage that is not in `stages` has to run. `failure` is set
/// when a stage failed for good. A field the record does not know makes the file unreadable.
///
/// Only this crate may write the file. A stage's command is given a copy to read. The one exception
/// is a person who removes `failure` to continue a run.
// TEMPORARY: the information about a run is kept only in this file in S3, also what the UI is to
// show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct RunRecord {
    pub input: Input,
    /// The stages that finished.
    pub stages: BTreeMap<Stage, FinishedStage>,
    pub failure: Option<Failure>,
}

impl RunRecord {
    /// The record of a run that has just started.
    pub(crate) const fn new(input: Input) -> Self {
        Self {
            input,
            stages: BTreeMap::new(),
            failure: None,
        }
    }

    /// Whether the record is as the start of its run wrote it: no stage recorded anything.
    pub(crate) fn is_new(&self) -> bool {
        *self == Self::new(self.input.clone())
    }

    #[must_use]
    pub fn has_finished(&self, stage: Stage) -> bool {
        self.stages.contains_key(&stage)
    }
}

/// What the run works with, written by its start. A stage that runs again gets the same input.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Input {
    pub run: RunId,
    /// The place of the run among the runs of the integration, counted from 1.
    ///
    /// A run that starts later has a higher number, so it orders the versions of a row.
    pub number: u32,
    pub integration: Integration,
    /// When the run was asked for.
    #[serde(with = "time::serde::rfc3339")]
    pub submitted_at: OffsetDateTime,
    /// The version of the vendor's source file that the run collects with.
    pub source_version: u32,
}

/// When the attempt that finished a stage ran.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FinishedStage {
    #[serde(with = "time::serde::rfc3339")]
    pub started_at: OffsetDateTime,
    #[serde(with = "time::serde::rfc3339")]
    pub finished_at: OffsetDateTime,
}

/// Why a stage failed for good.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Failure {
    pub stage: Stage,
    #[serde(with = "time::serde::rfc3339")]
    pub failed_at: OffsetDateTime,
    /// The reason the stage's command gave.
    pub message: Box<str>,
}

/// A stage of a run.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize, derive_more::Display,
)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    /// Reads the vendor and stores the rows of the run.
    #[display("collect")]
    Collect,
    /// Marks each row of the run as created or edited.
    #[display("capture")]
    Capture,
}

impl Stage {
    /// Every stage, in the order a run goes through them.
    pub const ALL: [Self; 2] = [Self::Collect, Self::Capture];
    /// The stage a run ends with.
    pub(crate) const LAST: Self = Self::ALL[Self::ALL.len() - 1];

    /// The stage that has to finish before this one, or `None` for the first stage.
    pub(crate) fn before(self) -> Option<Self> {
        let place = Self::ALL.iter().position(|stage| *stage == self)?;
        Self::ALL.get(place.checked_sub(1)?).copied()
    }
}
