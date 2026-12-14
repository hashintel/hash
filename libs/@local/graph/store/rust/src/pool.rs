use alloc::sync::Arc;
use core::error::Error;

use error_stack::Report;
use hash_graph_audit::Contextual;
use hash_graph_authorization::policies::store::{PolicyStore, PrincipalStore};
use hash_temporal_client::TemporalClient;

use crate::{
    account::AccountStore, api_token::ApiTokenStore, data_type::DataTypeStore, entity::EntityStore,
    entity_type::EntityTypeStore, property_type::PropertyTypeStore,
};

/// Managed pool to keep track about [`Store`]s.
///
/// A store carries the context it is acquired with. Which of its operations a caller may use
/// depends on what that context offers, see [`hash_graph_audit::Contextual`].
///
/// [`Store`]: Self::Store
pub trait StorePool {
    /// The error returned when acquiring a [`Store`].
    ///
    /// [`Store`]: Self::Store
    type Error: Error + Send + Sync + 'static;

    /// The store returned when acquiring with the context `A`.
    type Store<'pool, A>: AccountStore
        + ApiTokenStore
        + DataTypeStore
        + PropertyTypeStore
        + EntityTypeStore
        + EntityStore
        + PrincipalStore
        + PolicyStore
        + Contextual<Context = A>
        + Send
        + Sync
    where
        A: Send + Sync + 'static;

    /// Retrieves a [`Store`] from the pool, acting in `context`.
    ///
    /// [`Store`]: Self::Store
    fn acquire<A>(
        &self,
        temporal_client: Option<Arc<TemporalClient>>,
        context: A,
    ) -> impl Future<Output = Result<Self::Store<'_, A>, Report<Self::Error>>> + Send
    where
        A: Send + Sync + 'static;

    /// Retrieves an owned [`Store`] from the pool, acting in `context`.
    ///
    /// Using an owned [`Store`] makes it easier to leak the connection pool and it's not possible
    /// to reuse that connection. Therefore, [`acquire`] (which stores a lifetime-bound reference to
    /// the `StorePool`) should be preferred whenever possible.
    ///
    /// [`Store`]: Self::Store
    /// [`acquire`]: Self::acquire
    fn acquire_owned<A>(
        &self,
        temporal_client: Option<Arc<TemporalClient>>,
        context: A,
    ) -> impl Future<Output = Result<Self::Store<'static, A>, Report<Self::Error>>> + Send
    where
        A: Send + Sync + 'static;
}
