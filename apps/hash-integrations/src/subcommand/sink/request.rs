//! Outbound Graph REST bodies. The server's request and filter types are deserialize-only.

use hash_graph_store::subgraph::temporal_axes::QueryTemporalAxesUnresolved;
use hash_graph_temporal_versioning::{DecisionTime, Timestamp};
use serde::{Deserialize, Serialize, de::IgnoredAny};
use type_system::{
    knowledge::{
        entity::{
            Entity, EntityId, Link, id::EntityUuid, provenance::ProvidedEntityEditionProvenance,
        },
        property::{PropertyObjectWithMetadata, PropertyWithMetadata},
    },
    ontology::{BaseUrl, VersionedUrl},
    principal::{actor::ActorType, actor_group::WebId},
    provenance::{Location, OriginProvenance, OriginType, SourceProvenance, SourceType},
};
use uuid::Uuid;

pub(super) type DecisionAt = Timestamp<DecisionTime>;

pub(super) struct Record {
    pub entity_type: VersionedUrl,
    pub properties: PropertyObjectWithMetadata,
    pub link: Option<Link>,
    pub decision_at: Option<DecisionAt>,
}

#[derive(Serialize)]
struct Path {
    path: [&'static str; 1],
}

#[derive(Serialize)]
struct Parameter<T> {
    parameter: T,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum Filter<T> {
    Equal(Path, Parameter<T>),
    All(Vec<Self>),
    Any(Vec<Self>),
}

impl<T> Filter<T> {
    const fn equal(field: &'static str, parameter: T) -> Self {
        Self::Equal(Path { path: [field] }, Parameter { parameter })
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct EntityQuery {
    filter: Filter<Uuid>,
    temporal_axes: QueryTemporalAxesUnresolved,
    include_drafts: bool,
    include_permissions: bool,
    limit: usize,
}

impl EntityQuery {
    pub(super) fn identities(web: WebId, ids: impl ExactSizeIterator<Item = EntityUuid>) -> Self {
        let limit = ids.len() + 1;
        let matches = ids.map(|id| Filter::equal("uuid", id.into())).collect();
        Self {
            filter: Filter::All(vec![
                Filter::equal("webId", web.into()),
                Filter::Any(matches),
            ]),
            temporal_axes: QueryTemporalAxesUnresolved::live_only(),
            include_drafts: false,
            include_permissions: false,
            limit,
        }
    }
}

#[derive(Deserialize)]
pub(super) struct Page {
    pub entities: Vec<Entity>,
    // A non-null cursor means the bounded identity query returned an incomplete result.
    pub cursor: Option<IgnoredAny>,
}

#[derive(Serialize)]
#[serde(tag = "op", rename_all = "camelCase")]
pub(super) enum PropertyChange {
    Add {
        path: [BaseUrl; 1],
        property: Box<PropertyWithMetadata>,
    },
    Remove {
        path: [BaseUrl; 1],
    },
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Create {
    web_id: WebId,
    entity_uuid: EntityUuid,
    entity_type_ids: [VersionedUrl; 1],
    properties: PropertyObjectWithMetadata,
    link_data: Option<Link>,
    draft: bool,
    read_only: bool,
    provenance: ProvidedEntityEditionProvenance,
    #[serde(skip_serializing_if = "Option::is_none")]
    decision_time: Option<DecisionAt>,
}

impl Create {
    pub(super) fn new(
        id: EntityId,
        record: &Record,
        provenance: ProvidedEntityEditionProvenance,
    ) -> Self {
        Self {
            web_id: id.web_id,
            entity_uuid: id.entity_uuid,
            entity_type_ids: [record.entity_type.clone()],
            properties: record.properties.clone(),
            link_data: record.link.clone(),
            draft: false,
            read_only: true,
            provenance,
            decision_time: record.decision_at,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Patch {
    pub entity_id: EntityId,
    pub archived: bool,
    pub provenance: ProvidedEntityEditionProvenance,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub properties: Option<Vec<PropertyChange>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision_time: Option<DecisionAt>,
}

pub(super) fn provenance(instance: &str) -> ProvidedEntityEditionProvenance {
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

// Only the original scalar value, its data type and provenance belong to the
// integration. Graph adds canonical conversions and originalDataTypeId.
pub(super) fn patches(expected: &Record, actual: Entity) -> Result<Vec<PropertyChange>, String> {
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
            changes.push(PropertyChange::Add {
                path: [key.clone()],
                property: Box::new(wanted.clone()),
            });
        }
    }
    for key in stored.value.into_keys() {
        changes.push(PropertyChange::Remove { path: [key] });
    }
    Ok(changes)
}
