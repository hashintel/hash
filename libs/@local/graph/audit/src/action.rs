//! The actions audit events record.

use core::fmt;

use schemars::JsonSchema;
use serde_core::Serialize;

use crate::target::{TargetId, TargetKind};

/// The verbs of one [`TargetKind`]: what an action can do to an object of that kind.
///
/// Each kind has an enum of its own, so an action can only name a verb its kind has.
pub impl(crate) const trait Verb: Copy {
    /// The kind of object the verbs act on.
    const KIND: TargetKind;

    /// Returns the kind of object the verb acts on.
    fn kind(self) -> TargetKind {
        Self::KIND
    }

    /// Returns the name the verb is recorded under.
    ///
    /// Recorded audit events are never rewritten, so the name of a verb never changes.
    fn as_str(self) -> &'static str;

    /// Returns the name of the action that performs this verb on an object of [`KIND`](Self::KIND).
    fn name(self) -> AuditActionName;
}

/// What an action can do to an API token.
#[derive(Debug, Copy, Clone, Hash)]
#[derive_const(PartialEq, Eq)]
pub enum ApiTokenVerb {
    Create,
    Revoke,
}

const impl Verb for ApiTokenVerb {
    const KIND: TargetKind = TargetKind::ApiToken;

    fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Revoke => "revoke",
        }
    }

    fn name(self) -> AuditActionName {
        AuditActionName::ApiToken(self)
    }
}

/// What an action can do to a user.
#[derive(Debug, Copy, Clone, Hash)]
#[derive_const(PartialEq, Eq)]
pub enum UserVerb {
    Delete,
}

const impl Verb for UserVerb {
    const KIND: TargetKind = TargetKind::User;

    fn as_str(self) -> &'static str {
        match self {
            Self::Delete => "delete",
        }
    }

    fn name(self) -> AuditActionName {
        AuditActionName::User(self)
    }
}

/// The name of an action an audit event records: a [`Verb`] performed on a [`TargetKind`], recorded
/// as `kind.verb`, such as `api_token.create`.
#[derive(Debug, Copy, Clone, Hash)]
#[derive_const(PartialEq, Eq)]
pub enum AuditActionName {
    ApiToken(ApiTokenVerb),
    User(UserVerb),
}

impl AuditActionName {
    /// Returns the name the action `A` is recorded under.
    #[must_use]
    pub const fn of<A: AuditAction>() -> Self {
        A::VERB.name()
    }

    /// Returns the kind of object the action is performed on.
    #[must_use]
    pub const fn kind(self) -> TargetKind {
        match self {
            Self::ApiToken(verb) => verb.kind(),
            Self::User(verb) => verb.kind(),
        }
    }

    /// Returns the name the verb of the action is recorded under.
    #[must_use]
    pub const fn verb(self) -> &'static str {
        match self {
            Self::ApiToken(verb) => verb.as_str(),
            Self::User(verb) => verb.as_str(),
        }
    }
}

impl fmt::Display for AuditActionName {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(fmt, "{}.{}", self.kind().as_str(), self.verb())
    }
}

/// An action an audit event records.
///
/// The crate that owns a change defines the type for its action. The serialized fields of that
/// type are the details of the action, and a field needed only for the
/// [`target`](Self::target) is skipped with `#[serde(skip)]`. The details hold identifiers and
/// enumerated values only: no entity content, credentials, tokens, email addresses or names.
///
/// Recorded audit events are never rewritten, so a field added to an action later is optional.
pub trait AuditAction: Serialize + JsonSchema {
    /// The identifier of the object the action is performed on. Its kind is the kind in the name of
    /// the action, also when an event has no target.
    type Target: TargetId;

    /// What the action does to its target.
    const VERB: <Self::Target as TargetId>::Verb;

    /// Returns the object the action was performed on.
    fn target(&self) -> Option<Self::Target>;
}
