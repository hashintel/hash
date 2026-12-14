//! How a handler reaches the store: through [`RequestStores`], which binds every store it hands
//! out to the request the handler answers.

use alloc::sync::Arc;

use aide::OperationInput;
use axum::{
    extract::{FromRef, FromRequestParts},
    response::{IntoResponse, Response},
};
use error_stack::Report;
use hash_graph_audit::{ClientRequest, StoreContext};
use hash_graph_store::pool::StorePool;
use hash_temporal_client::TemporalClient;
use http::request::Parts;

use super::{ApiState, request::Client};

/// The store pool and the Temporal client, as the state of a router hands them to
/// [`RequestStores`].
///
/// Its fields are private: a handler reaches the pool in this state only through
/// [`RequestStores`].
pub(crate) struct StoreAccess<S> {
    pool: Arc<S>,
    temporal_client: Option<Arc<TemporalClient>>,
}

impl<S> StoreAccess<S> {
    pub(crate) const fn new(pool: Arc<S>, temporal_client: Option<Arc<TemporalClient>>) -> Self {
        Self {
            pool,
            temporal_client,
        }
    }
}

impl<S> FromRef<ApiState<S>> for StoreAccess<S> {
    fn from_ref(input: &ApiState<S>) -> Self {
        input.stores.clone()
    }
}

impl<S> Clone for StoreAccess<S> {
    fn clone(&self) -> Self {
        Self {
            pool: Arc::clone(&self.pool),
            temporal_client: self.temporal_client.clone(),
        }
    }
}

/// The stores a handler may acquire: each serves the request the handler answers.
///
/// Rejects the request on routes without the layer capturing the client. A route whose state
/// provides no [`StoreAccess`] does not compile.
pub(crate) struct RequestStores<S> {
    access: StoreAccess<S>,
    request: ClientRequest,
}

impl<S: StorePool + Send + Sync> RequestStores<S> {
    /// The request the handler answers.
    pub(crate) const fn request(&self) -> &ClientRequest {
        &self.request
    }

    /// Acquires a store for the request, acting as `actor`.
    ///
    /// An `actor` of [`None`] reads as the public actor. An `actor` of `()` reaches only operations
    /// without an actor, such as seeding the system policies.
    ///
    /// The store starts the workflows that follow a write, such as computing embeddings, through
    /// the Temporal client.
    ///
    /// # Errors
    ///
    /// Returns the pool's error if no store can be acquired.
    pub(crate) async fn acquire<A: Send + Sync + 'static>(
        &self,
        actor: A,
    ) -> Result<S::Store<'_, StoreContext<A, ClientRequest>>, Report<S::Error>> {
        self.access
            .pool
            .acquire(
                self.access.temporal_client.clone(),
                StoreContext {
                    actor,
                    origin: self.request.clone(),
                },
            )
            .await
    }
}

impl<S, St> FromRequestParts<St> for RequestStores<S>
where
    StoreAccess<S>: FromRef<St>,
    St: Sync,
{
    type Rejection = Response;

    async fn from_request_parts(parts: &mut Parts, state: &St) -> Result<Self, Self::Rejection> {
        let Client(request) = Client::from_request_parts(parts, state)
            .await
            .map_err(IntoResponse::into_response)?;

        Ok(Self {
            access: StoreAccess::from_ref(state),
            request,
        })
    }
}

impl<S> OperationInput for RequestStores<S> {}
