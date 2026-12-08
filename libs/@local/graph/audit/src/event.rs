//! The record of one action.

use alloc::boxed::Box;
use core::fmt;

use serde_core::Serialize;
use time::OffsetDateTime;
use type_system::principal::actor_group::WebId;
use uuid::{NoContext, Timestamp, Uuid};

use crate::{
    action::{AuditAction, AuditActionName},
    context::AuditContext,
    target::Target,
};

/// The identifier of an audit event: a version 7 UUID, which begins with the
/// [`time`](AuditEvent::time) of its event to the millisecond.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct AuditEventId(Uuid);

impl AuditEventId {
    /// Generates the identifier of an event recorded at `time`.
    ///
    /// # Panics
    ///
    /// Panics if `time` is before the Unix epoch.
    pub(crate) fn at(time: OffsetDateTime) -> Self {
        let seconds =
            u64::try_from(time.unix_timestamp()).expect("should not be before the Unix epoch");

        Self(Uuid::new_v7(Timestamp::from_unix(
            NoContext,
            seconds,
            time.nanosecond(),
        )))
    }
}

impl From<AuditEventId> for Uuid {
    fn from(event_id: AuditEventId) -> Self {
        event_id.0
    }
}

/// How the action an audit event records ended.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum Outcome {
    Success,
}

/// The view of an [`AuditAction`] that an [`AuditEvent`] holds without naming its type.
trait RecordedAction: Send + Sync {
    fn name(&self) -> AuditActionName;

    fn target(&self) -> Option<Target>;

    fn details(&self) -> &dyn erased_serde::Serialize;
}

impl<A> RecordedAction for A
where
    A: AuditAction + Send + Sync,
{
    fn name(&self) -> AuditActionName {
        AuditActionName::of::<A>()
    }

    fn target(&self) -> Option<Target> {
        AuditAction::target(self).map(Target::from)
    }

    fn details(&self) -> &dyn erased_serde::Serialize {
        self
    }
}

/// Formats the details of an action as the JSON they serialize to.
struct JsonDetails<'a>(&'a dyn erased_serde::Serialize);

impl fmt::Debug for JsonDetails<'_> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        let json = if fmt.alternate() {
            serde_json::to_string_pretty(self.0)
        } else {
            serde_json::to_string(self.0)
        };

        match json {
            Ok(json) => fmt.write_str(&json),
            Err(error) => write!(fmt, "<failed to serialize: {error}>"),
        }
    }
}

/// The record of one action: who performed it, on what, when and from where.
pub struct AuditEvent {
    pub mut(self) id: AuditEventId,
    pub mut(self) time: OffsetDateTime,
    pub mut(self) context: AuditContext,
    /// The web the action took place in. The web of a user has the ID of that user.
    pub mut(self) web_id: Option<WebId>,
    pub mut(self) outcome: Outcome,
    action: Box<dyn RecordedAction>,
}

impl AuditEvent {
    /// Records that the actor of `context` performed `action` in `web_id` just now.
    #[must_use]
    pub fn new<A>(context: AuditContext, web_id: Option<WebId>, action: A) -> Self
    where
        A: AuditAction + Send + Sync + 'static,
    {
        let time = OffsetDateTime::now_utc();

        Self {
            id: AuditEventId::at(time),
            time,
            context,
            web_id,
            outcome: Outcome::Success,
            action: Box::new(action),
        }
    }

    /// Returns the name of the recorded action.
    #[must_use]
    pub fn action_name(&self) -> AuditActionName {
        self.action.name()
    }

    /// Returns the object the recorded action was performed on.
    #[must_use]
    pub fn target(&self) -> Option<Target> {
        self.action.target()
    }

    /// Returns the details of the recorded action: the serialized fields of its type.
    #[must_use]
    pub fn details(&self) -> impl Serialize + '_ {
        self.action.details()
    }
}

impl fmt::Debug for AuditEvent {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("AuditEvent")
            .field("id", &self.id)
            .field("time", &self.time)
            .field("context", &self.context)
            .field("web_id", &self.web_id)
            .field("outcome", &self.outcome)
            .field("action", &format_args!("{}", self.action_name()))
            .field("target", &self.target())
            .field("details", &JsonDetails(self.action.details()))
            .finish()
    }
}
