//! Who an operation acts for and where its work comes from.

use core::fmt;

use type_system::principal::actor::ActorId;

use crate::request::ClientRequest;

/// Something that carries the context its operations run in.
///
/// Each operation bounds the context on what it uses: [`ActorAttribution`] to act as an actor or
/// as the public actor, `ActorAttribution<Actor = ActorId>` to act as an actor, and
/// [`OriginAttribution`] to name where its work comes from. A write made for a caller needs both,
/// which [`CallerAttribution`] names.
pub trait Contextual {
    /// The context the operations run in.
    type Context;

    /// The context the operations run in.
    fn context(&self) -> &Self::Context;
}

/// A context that acts as an actor, or as the public actor.
pub impl(crate) trait ActorAttribution {
    /// [`ActorId`] for a context acting as an actor, [`Option<ActorId>`] for one that may act as
    /// the public actor.
    type Actor: Copy + fmt::Debug + Into<Option<ActorId>>;

    /// The actor the context acts as, [`None`] for the public actor.
    fn actor(&self) -> Self::Actor;
}

/// Where work comes from: a client's request, or [`Unrequested`] for work no client asked for.
///
/// No other crate names an origin of its own:
///
/// ```compile_fail
/// # use hash_graph_audit::{ClientRequest, Origin};
/// struct Elsewhere;
///
/// impl Origin for Elsewhere {
///     fn request(&self) -> Option<&ClientRequest> {
///         None
///     }
/// }
/// ```
pub impl(crate) trait Origin {
    /// The request the work serves, [`None`] for [`Unrequested`] work.
    fn request(&self) -> Option<&ClientRequest>;
}

/// The origin of work no client requested, such as a migration, a command-line task or a test,
/// and of an RPC call, whose client is not captured.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Unrequested;

impl Origin for ClientRequest {
    fn request(&self) -> Option<&ClientRequest> {
        Some(self)
    }
}

impl Origin for Unrequested {
    fn request(&self) -> Option<&ClientRequest> {
        None
    }
}

/// A context that names where its work comes from.
pub impl(crate) trait OriginAttribution {
    /// Where the work of the context comes from.
    type Origin: Origin + Clone + Send + Sync;

    /// Where the work of the context comes from.
    fn origin(&self) -> &Self::Origin;
}

/// A context that acts as an actor for a named origin, as every write made for a caller needs.
pub impl(crate) trait CallerAttribution:
    ActorAttribution<Actor = ActorId> + OriginAttribution
{
}

impl<C> CallerAttribution for C where C: ActorAttribution<Actor = ActorId> + OriginAttribution {}

/// The context of a store, made of an actor and the origin of its work.
///
/// `A` is [`ActorId`] for a context acting as an actor, [`Option<ActorId>`] for one that may act
/// as the public actor, and `()` for one without an actor, which can neither read nor write for a
/// caller. `O` is the [`Origin`] of the work.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoreContext<A, O> {
    /// The actor the context acts as.
    pub actor: A,
    /// Where the work of the context comes from.
    pub origin: O,
}

impl<O> ActorAttribution for StoreContext<ActorId, O> {
    type Actor = ActorId;

    fn actor(&self) -> ActorId {
        self.actor
    }
}

impl<O> ActorAttribution for StoreContext<Option<ActorId>, O> {
    type Actor = Option<ActorId>;

    fn actor(&self) -> Option<ActorId> {
        self.actor
    }
}

impl<A, O: Origin + Clone + Send + Sync> OriginAttribution for StoreContext<A, O> {
    type Origin = O;

    fn origin(&self) -> &O {
        &self.origin
    }
}

/// A bare origin is a context without an actor.
impl OriginAttribution for Unrequested {
    type Origin = Self;

    fn origin(&self) -> &Self {
        self
    }
}

impl OriginAttribution for ClientRequest {
    type Origin = Self;

    fn origin(&self) -> &Self {
        self
    }
}
