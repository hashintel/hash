use alloc::sync::Arc;
use core::error::Error;

use error_stack::Report;
use hash_graph_audit::{ActorAttribution, Contextual, Origin, StoreContext};
use hash_graph_authorization::policies::store::{PolicyStore, PrincipalStore};
use hash_temporal_client::TemporalClient;

use crate::{
    account::AccountStore, api_token::ApiTokenStore, data_type::DataTypeStore, entity::EntityStore,
    entity_type::EntityTypeStore, property_type::PropertyTypeStore,
};

/// Managed pool to keep track about [`Store`]s.
///
/// A store carries the context it is acquired with. Which of its operations a caller may use
/// depends on what that context offers, see [`hash_graph_audit::Contextual`]. Callers acquire a
/// store through [`acquire`], which builds that context.
///
/// [`Store`]: Self::Store
/// [`acquire`]: Self::acquire
pub trait StorePool {
    /// The error returned when acquiring a [`Store`].
    ///
    /// [`Store`]: Self::Store
    type Error: Error + Send + Sync + 'static;

    /// The store returned when acquiring with the context `C`.
    type Store<'pool, C>: AccountStore
        + ApiTokenStore
        + DataTypeStore
        + PropertyTypeStore
        + EntityTypeStore
        + EntityStore
        + PrincipalStore
        + PolicyStore
        + Contextual<Context = C>
        + Send
        + Sync
    where
        C: Send + Sync + 'static;

    /// Starts acquiring a [`Store`] without an actor, an origin, or a Temporal client.
    ///
    /// The returned [`Acquire`] adds them and is awaited for the store.
    ///
    /// [`Store`]: Self::Store
    fn acquire(&self) -> Acquire<'_, Self>
    where
        Self: Sized,
    {
        Acquire {
            pool: self,
            temporal_client: None,
            context: StoreContext {
                actor: (),
                origin: (),
            },
        }
    }

    /// Retrieves a [`Store`] from the pool, acting in `context`.
    ///
    /// The pool implements this, a caller uses [`acquire`].
    ///
    /// [`Store`]: Self::Store
    /// [`acquire`]: Self::acquire
    #[expect(clippy::type_complexity)]
    fn acquire_in<A, O>(
        &self,
        temporal_client: Option<Arc<TemporalClient>>,
        context: StoreContext<A, O>,
    ) -> impl Future<Output = Result<Self::Store<'_, StoreContext<A, O>>, Report<Self::Error>>> + Send
    where
        A: Send + Sync + 'static,
        O: Send + Sync + 'static;

    /// Retrieves an owned [`Store`] from the pool, acting in `context`.
    ///
    /// The pool implements this, a caller uses [`Acquire::owned`].
    ///
    /// [`Store`]: Self::Store
    #[expect(clippy::type_complexity)]
    fn acquire_owned_in<A, O>(
        &self,
        temporal_client: Option<Arc<TemporalClient>>,
        context: StoreContext<A, O>,
    ) -> impl Future<Output = Result<Self::Store<'static, StoreContext<A, O>>, Report<Self::Error>>> + Send
    where
        A: Send + Sync + 'static,
        O: Send + Sync + 'static;
}

/// A [`Store`] being acquired from the pool `P`, acting as `A` for work from `O`.
///
/// [`StorePool::acquire`] starts it with neither actor nor origin, written `()`. Each is set once,
/// in either order, by [`actor`] and [`origin`]. Awaiting it retrieves the store.
///
/// ```no_run
/// # use hash_graph_audit::Internal;
/// # use hash_graph_store::pool::StorePool;
/// # use type_system::principal::actor::ActorId;
/// # async fn acquire(pool: &(impl StorePool + Sync), actor: ActorId) {
/// let store = pool.acquire().actor(actor).origin(Internal).await;
/// # }
/// ```
///
/// Neither is set twice:
///
/// ```compile_fail,E0599
/// # use hash_graph_audit::Internal;
/// # use hash_graph_store::pool::StorePool;
/// # async fn acquire(pool: &(impl StorePool + Sync)) {
/// let store = pool.acquire().origin(Internal).origin(Internal).await;
/// # }
/// ```
///
/// ```compile_fail,E0599
/// # use hash_graph_store::pool::StorePool;
/// # use type_system::principal::actor::ActorId;
/// # async fn acquire(pool: &(impl StorePool + Sync), actor: ActorId) {
/// let store = pool.acquire().actor(actor).actor(actor).await;
/// # }
/// ```
///
/// [`Store`]: StorePool::Store
/// [`actor`]: Self::actor
/// [`origin`]: Self::origin
#[must_use = "a store is only acquired when this is awaited"]
pub struct Acquire<'pool, P, A = (), O = ()> {
    pool: &'pool P,
    temporal_client: Option<Arc<TemporalClient>>,
    context: StoreContext<A, O>,
}

impl<'pool, P, O> Acquire<'pool, P, (), O> {
    /// Acts as `actor`: an [`ActorId`], or an [`Option<ActorId>`] whose [`None`] reads as the
    /// public actor.
    ///
    /// [`ActorId`]: type_system::principal::actor::ActorId
    pub fn actor<A>(self, actor: A) -> Acquire<'pool, P, A, O>
    where
        StoreContext<A, O>: ActorAttribution,
    {
        Acquire {
            pool: self.pool,
            temporal_client: self.temporal_client,
            context: StoreContext {
                actor,
                origin: self.context.origin,
            },
        }
    }
}

impl<'pool, P, A> Acquire<'pool, P, A, ()> {
    /// Names where the work of the store comes from: the client's request, or [`Internal`] work.
    ///
    /// [`Internal`]: hash_graph_audit::Internal
    pub fn origin<O: Origin>(self, origin: O) -> Acquire<'pool, P, A, O> {
        Acquire {
            pool: self.pool,
            temporal_client: self.temporal_client,
            context: StoreContext {
                actor: self.context.actor,
                origin,
            },
        }
    }
}

impl<P, A, O> Acquire<'_, P, A, O> {
    /// Starts the workflows that follow a write, such as computing embeddings, through
    /// `temporal_client`. Without one the store starts none.
    pub fn temporal_client(mut self, temporal_client: Option<Arc<TemporalClient>>) -> Self {
        self.temporal_client = temporal_client;
        self
    }
}

impl<P, A, O> Acquire<'_, P, A, O>
where
    P: StorePool + Sync,
    A: Send + Sync + 'static,
    O: Send + Sync + 'static,
{
    /// Retrieves an owned [`Store`], which does not borrow the pool.
    ///
    /// An owned store makes it easier to leak the connection pool, and its connection cannot be
    /// reused. Awaiting [`Acquire`] itself should be preferred whenever possible.
    ///
    /// # Errors
    ///
    /// Returns the pool's error if no store can be acquired.
    ///
    /// [`Store`]: StorePool::Store
    pub async fn owned(self) -> Result<P::Store<'static, StoreContext<A, O>>, Report<P::Error>> {
        self.pool
            .acquire_owned_in(self.temporal_client, self.context)
            .await
    }
}

impl<'pool, P, A, O> IntoFuture for Acquire<'pool, P, A, O>
where
    P: StorePool + Sync,
    A: Send + Sync + 'static,
    O: Send + Sync + 'static,
{
    type Output = Result<P::Store<'pool, StoreContext<A, O>>, Report<P::Error>>;

    type IntoFuture = impl Future<Output = Self::Output> + Send + 'pool;

    fn into_future(self) -> Self::IntoFuture {
        self.pool.acquire_in(self.temporal_client, self.context)
    }
}
