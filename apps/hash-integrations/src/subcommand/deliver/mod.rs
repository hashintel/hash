//! Reconcile a complete, tested gold publication. The destination itself is the
//! delivery state: a retry after a partial bulk load compares actual editions.

mod gold;
mod graph;
mod ontology;

use std::{
    collections::HashMap,
    io::{self, Write as _},
    path::PathBuf,
};

use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};
use type_system::{
    knowledge::{
        entity::{Entity, EntityId, provenance::ProvidedEntityEditionProvenance},
        property::{PropertyObjectWithMetadata, PropertyWithMetadata},
    },
    principal::{
        actor::{ActorEntityUuid, ActorType},
        actor_group::WebId,
    },
    provenance::{Location, OriginProvenance, OriginType, SourceProvenance, SourceType},
};
use uuid::Uuid;

use self::{
    gold::{Record, Snapshot},
    graph::{Graph, current},
};

type Result<T> = core::result::Result<T, Box<dyn core::error::Error + Send + Sync>>;

#[derive(Debug, clap::Args)]
pub struct DeliverArgs {
    /// A local `DuckLake` catalog with `gold.ontology`, `gold.entities` and `gold.links`.
    #[arg(long)]
    catalog: PathBuf,
    /// The tested publication JSON (snapshot, table identities and row counts).
    #[arg(long)]
    publication: PathBuf,
    /// Stable source namespace used for identity and provenance.
    #[arg(long)]
    instance: String,
    /// Local Graph on 127.0.0.1. Authentication uses `HASH_SERVICE_SECRET`.
    #[arg(long, env = "HASH_GRAPH_HTTP_PORT")]
    port: u16,
    #[arg(long, env = "HASH_WEB_ID")]
    web: Uuid,
    /// Machine actor authorized to write to the destination web.
    #[arg(long, env = "HASH_ACTOR_ID")]
    actor: Uuid,
    /// Check the entire destination without modifying it.
    #[arg(long, conflicts_with = "archive_missing")]
    verify_only: bool,
    /// Archive records owned by this actor and instance absent from the complete snapshot.
    #[arg(long)]
    archive_missing: bool,
}

fn provenance(instance: &str) -> ProvidedEntityEditionProvenance {
    ProvidedEntityEditionProvenance {
        actor_type: ActorType::Machine,
        origin: OriginProvenance::from_empty_type(OriginType::Api),
        sources: vec![SourceProvenance {
            ty: SourceType::Integration,
            entity_id: None,
            authors: Vec::new(),
            location: Some(Location {
                name: Some(instance.to_owned()),
                uri: None,
                description: None,
            }),
            first_published: None,
            last_updated: None,
            loaded_at: None,
        }],
    }
}

#[derive(Deserialize)]
struct Page {
    entities: Vec<Entity>,
    cursor: Option<Value>,
}

async fn read_web(graph: &Graph, web: WebId) -> Result<HashMap<EntityId, Entity>> {
    let mut records = HashMap::new();
    let mut cursor = None;
    loop {
        let page: Page = graph
            .request(
                Method::POST,
                "entities/query",
                &json!({
                    "filter":{"equal":[{"path":["webId"]},{"parameter":web}]},
                    "temporalAxes":current(), "includeDrafts":false, "includePermissions":false,
                    "limit":500, "cursor":cursor
                }),
            )
            .await?;
        if page.entities.is_empty() && page.cursor.is_some() {
            return Err("empty Graph page with cursor".into());
        }
        for item in page.entities {
            let id = item.metadata.record_id.entity_id;
            if id.web_id != web || id.draft_id.is_some() || records.insert(id, item).is_some() {
                return Err(format!("unexpected or duplicate Graph identity: {id}").into());
            }
        }
        if page.cursor.is_none() {
            return Ok(records);
        }
        cursor = page.cursor;
    }
}

// Only the original scalar value, its data type and provenance belong to the
// integration. Graph adds canonical conversions and originalDataTypeId.
fn patches(expected: &Record, actual: Entity) -> Result<Vec<Value>> {
    let mut stored =
        PropertyObjectWithMetadata::from_parts(actual.properties, Some(actual.metadata.properties))
            .map_err(|error| format!("invalid Graph property metadata: {error}"))?;
    let mut changes = Vec::new();
    for (key, wanted) in &expected.properties.value {
        let mut current = stored.value.remove(key);
        if let Some(PropertyWithMetadata::Value(value)) = &mut current {
            value.metadata.canonical.clear();
            value.metadata.original_data_type_id = None;
        }
        if current.as_ref() != Some(wanted) {
            changes.push(json!({"op":"add", "path":[key], "property":wanted}));
        }
    }
    for key in stored.value.keys() {
        changes.push(json!({"op":"remove", "path":[key]}));
    }
    Ok(changes)
}

#[derive(Default)]
struct Writes {
    creates: Vec<Value>,
    updates: Vec<Value>,
    archives: Vec<Value>,
}

#[derive(Default)]
struct Plan {
    entities: Writes,
    links: Writes,
}

impl Plan {
    fn reconcile(
        snapshot: &Snapshot,
        mut existing: HashMap<EntityId, Entity>,
        actor: ActorEntityUuid,
        source: &ProvidedEntityEditionProvenance,
    ) -> Result<Self> {
        let mut plan = Self::default();
        let owned = |item: &Entity| {
            let metadata = &item.metadata;
            metadata.read_only
                && metadata.provenance.edition.created_by_id == actor
                && metadata.provenance.edition.provided == *source
        };
        for (&id, record) in &snapshot.records {
            let writes = if record.link.is_some() {
                &mut plan.links
            } else {
                &mut plan.entities
            };
            if let Some(item) = existing.remove(&id) {
                if !owned(&item)
                    || item.link_data != record.link
                    || item.metadata.entity_type_ids.len() != 1
                    || !item.metadata.entity_type_ids.contains(&record.entity_type)
                {
                    return Err(format!("Graph ownership, type or endpoint conflict: {id}").into());
                }
                let archived = item.metadata.archived;
                let changes = patches(record, item)?;
                if archived || !changes.is_empty() {
                    let patch = if changes.is_empty() {
                        json!({"entityId":id, "archived":false, "provenance":source})
                    } else {
                        json!({"entityId":id, "archived":false, "provenance":source,"properties":changes})
                    };
                    writes.updates.push(patch);
                }
            } else {
                writes.creates.push(json!({
                    "webId":id.web_id, "entityUuid":id.entity_uuid, "entityTypeIds":[record.entity_type],
                    "properties":record.properties, "linkData":record.link, "draft":false,
                    "readOnly":true, "provenance":source
                }));
            }
        }
        for (id, item) in existing {
            if !item.metadata.archived && owned(&item) {
                let writes = if item.link_data.is_some() {
                    &mut plan.links
                } else {
                    &mut plan.entities
                };
                writes
                    .archives
                    .push(json!({"entityId":id, "archived":true, "provenance":source}));
            }
        }
        Ok(plan)
    }

    const fn counts(&self) -> [usize; 3] {
        [
            self.entities.creates.len() + self.links.creates.len(),
            self.entities.updates.len() + self.links.updates.len(),
            self.entities.archives.len() + self.links.archives.len(),
        ]
    }

    async fn apply(&self, graph: &Graph) -> Result<()> {
        for (method, requests) in [
            (Method::POST, &self.entities.creates),
            (Method::PATCH, &self.entities.updates),
            (Method::POST, &self.links.creates),
            (Method::PATCH, &self.links.updates),
            (Method::PATCH, &self.links.archives),
            (Method::PATCH, &self.entities.archives),
        ] {
            for batch in requests.chunks(100) {
                let result: Vec<Value> = graph
                    .request(method.clone(), "entities/bulk", batch)
                    .await?;
                if result.len() != batch.len() {
                    return Err("incomplete Graph bulk response".into());
                }
            }
        }
        Ok(())
    }
}

impl DeliverArgs {
    pub(super) async fn execute(&self) -> Result<()> {
        if self.instance.trim().is_empty() || self.instance.contains("::") {
            return Err("expected a nonempty integration instance without ::".into());
        }
        let web = WebId::new(self.web);
        let actor = ActorEntityUuid::new(self.actor);
        let source = provenance(&self.instance);
        let snapshot = Snapshot::read(&self.catalog, &self.publication, web, &self.instance)?;
        let graph = Graph::new(self.port, actor)?;
        let plan = Plan::reconcile(&snapshot, read_web(&graph, web).await?, actor, &source)?;
        let [created, patched, archived] = plan.counts();
        if archived > 0 && !self.archive_missing {
            return Err(format!(
                "{archived} stale records; inspect this publication before opting in to \
                 --archive-missing"
            )
            .into());
        }
        let provisioned =
            ontology::ensure(&graph, &snapshot.types, &source, self.verify_only).await?;
        if created + patched + archived > 0 {
            if self.verify_only {
                return Err(format!("Graph differs: {created} missing, {patched} changed").into());
            }
            plan.apply(&graph).await?;
            let remaining =
                Plan::reconcile(&snapshot, read_web(&graph, web).await?, actor, &source)?.counts();
            if remaining != [0; 3] {
                return Err(
                    format!("read-back mismatch (missing, changed, stale): {remaining:?}").into(),
                );
            }
        }
        let properties: usize = snapshot
            .records
            .values()
            .map(|record| record.properties.value.len())
            .sum();
        writeln!(
            io::stdout(),
            "{}",
            json!({
                "snapshot":snapshot.version,"web":web,"ontology":snapshot.types.len(),"provisioned":provisioned,
                "created":created,"patched":patched,"archived":archived,
                "verified":{"entities":snapshot.entities,"links":snapshot.links,"properties":properties}
            })
        )?;
        Ok(())
    }
}
