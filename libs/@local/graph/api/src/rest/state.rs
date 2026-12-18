use alloc::sync::Arc;

use axum::extract::FromRef;
use hash_graph_store::{filter::protection::PropertyProtectionFilterConfig, pool::StorePool};

use super::{PublicApiConfig, internal::CompilerState, stores::StoreAccess};

/// The store access [`RequestStores`] draws on, and the configuration a handler reads through
/// [`State`].
///
/// [`RequestStores`]: super::stores::RequestStores
///
/// [`State`]: axum::extract::State
pub(crate) struct ApiState<S> {
    pub mut(self) stores: StoreAccess<S>,
    pub mut(self) public_api_config: PublicApiConfig,
    pub mut(self) compiler: Arc<CompilerState>,
    pub mut(self) filter_protection: Arc<PropertyProtectionFilterConfig<'static>>,
}

impl<S: StorePool> ApiState<S> {
    pub(crate) const fn new(
        stores: StoreAccess<S>,
        public_api_config: PublicApiConfig,
        compiler: Arc<CompilerState>,
        filter_protection: Arc<PropertyProtectionFilterConfig<'static>>,
    ) -> Self {
        Self {
            stores,
            public_api_config,
            compiler,
            filter_protection,
        }
    }
}

impl<S> Clone for ApiState<S> {
    fn clone(&self) -> Self {
        Self {
            stores: self.stores.clone(),
            public_api_config: self.public_api_config,
            compiler: Arc::clone(&self.compiler),
            filter_protection: Arc::clone(&self.filter_protection),
        }
    }
}

impl<S> FromRef<ApiState<S>> for Arc<CompilerState> {
    fn from_ref(input: &ApiState<S>) -> Self {
        Self::clone(&input.compiler)
    }
}

pub(crate) struct FilterProtection(pub Arc<PropertyProtectionFilterConfig<'static>>);

impl<S> FromRef<ApiState<S>> for FilterProtection {
    fn from_ref(input: &ApiState<S>) -> Self {
        Self(Arc::clone(&input.filter_protection))
    }
}
