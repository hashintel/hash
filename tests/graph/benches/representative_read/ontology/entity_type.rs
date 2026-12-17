use core::cell::RefCell;

use criterion::{BatchSize::SmallInput, Bencher};
use hash_graph_store::{
    entity_type::{CommonQueryEntityTypesParams, EntityTypeStore as _, QueryEntityTypesParams},
    filter::Filter,
    subgraph::temporal_axes::QueryTemporalAxesUnresolved,
};
use rand::{prelude::IteratorRandom as _, rng};
use tokio::runtime::Runtime;
use type_system::{ontology::VersionedUrl, principal::actor::ActorId};

use crate::util::Store;

#[expect(
    clippy::await_holding_refcell_ref,
    reason = "criterion drives one benchmark future at a time to completion on a single thread, \
              so the `RefCell` borrow is never contended"
)]
pub fn bench_get_entity_type_by_id(
    bencher: &mut Bencher,
    runtime: &Runtime,
    store: &RefCell<&mut Store>,
    actor_id: ActorId,
    entity_type_ids: &[VersionedUrl],
) {
    bencher.to_async(runtime).iter_batched(
        || {
            // Each iteration, *before timing*, pick a random entity type from the sample to query
            entity_type_ids
                .iter()
                .choose(&mut rng())
                .expect("could not choose random entity type")
        },
        |entity_type_id| async move {
            store
                .borrow_mut()
                .acting_as(Some(actor_id))
                .query_entity_types(QueryEntityTypesParams {
                    request: CommonQueryEntityTypesParams {
                        filter: Filter::for_versioned_url(entity_type_id),
                        temporal_axes: QueryTemporalAxesUnresolved::all(),
                        after: None,
                        limit: None,
                        include_count: false,
                        include_web_ids: false,
                        include_edition_created_by_ids: false,
                    },
                    include_entity_types: None,
                })
                .await
                .expect("failed to read entity type from store");
        },
        SmallInput,
    );
}
