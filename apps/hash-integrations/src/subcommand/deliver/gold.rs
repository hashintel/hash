//! Read one tested snapshot, never the latest rows or the preview samples.

use alloc::collections::BTreeMap;
use std::{collections::HashMap, fs, path::Path, process::Command};

use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use type_system::{
    knowledge::{
        entity::{EntityId, Link, LinkEndpoint, id::EntityUuid},
        property::{
            PropertyObjectWithMetadata, PropertyWithMetadata, metadata::PropertyProvenance,
        },
    },
    ontology::VersionedUrl,
    principal::actor_group::WebId,
};
use uuid::Uuid;

use super::Result;

#[derive(Deserialize)]
struct Publication {
    version: u64,
    tables: BTreeMap<String, Uuid>,
    counts: Counts,
}

#[derive(Deserialize)]
struct Counts {
    ontology: usize,
    entities: usize,
    links: usize,
}

#[derive(Deserialize)]
struct Definition {
    type_id: String,
    kind: String,
    schema: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct EntityRow {
    entity_type: VersionedUrl,
    source_id: String,
    properties: PropertyObjectWithMetadata,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LinkRow {
    link_type: VersionedUrl,
    left_type: VersionedUrl,
    left_id: String,
    right_type: VersionedUrl,
    right_id: String,
    properties: PropertyObjectWithMetadata,
}

pub(super) struct Record {
    pub entity_type: VersionedUrl,
    pub properties: PropertyObjectWithMetadata,
    pub link: Option<Link>,
}

pub(super) struct Snapshot {
    pub version: u64,
    pub types: BTreeMap<String, Value>,
    pub records: HashMap<EntityId, Record>,
    pub entities: usize,
    pub links: usize,
}

// Compatibility with the original HASH integration IDs. Direction and both
// endpoint types are part of the link's source identity.
fn identity(web: WebId, instance: &str, ty: &VersionedUrl, source: &str) -> Result<EntityId> {
    const NAMESPACE: Uuid = Uuid::from_u128(0xD6E2_C7A1_F84B_4E3A_9C0D_5B7F_1E3A_2D4C);
    if source.trim().is_empty() {
        return Err(format!("empty source ID for {ty}").into());
    }
    let name = format!("{instance}::{ty}::{source}");
    Ok(EntityId {
        web_id: web,
        entity_uuid: EntityUuid::new(Uuid::new_v5(&NAMESPACE, name.as_bytes())),
        draft_id: None,
    })
}

fn query<T: DeserializeOwned>(catalog: &Path, sql: &str) -> Result<Vec<T>> {
    let result = Command::new("duckdb")
        .args(["-no-agent", "-readonly", "-bail", "-noheader", "-list"])
        .arg(format!(
            "ducklake:{}",
            catalog
                .canonicalize()?
                .to_str()
                .ok_or("invalid catalog path")?
        ))
        .arg("-c")
        .arg(format!("select to_json(r) from ({sql}) as r"))
        .output()?;
    if !result.status.success() {
        return Err(format!(
            "DuckLake read failed: {}",
            String::from_utf8_lossy(&result.stderr)
        )
        .into());
    }
    Ok(serde_json::Deserializer::from_slice(&result.stdout)
        .into_iter()
        .collect::<serde_json::Result<_>>()?)
}

impl Snapshot {
    pub(super) fn read(
        catalog: &Path,
        publication: &Path,
        web: WebId,
        instance: &str,
    ) -> Result<Self> {
        let Publication {
            version,
            tables,
            counts,
        } = serde_json::from_slice(&fs::read(publication)?)?;
        let actual: Vec<BTreeMap<String, Uuid>> = query(
            catalog,
            "select max(table_uuid) filter (table_name='entities') as entities,
                    max(table_uuid) filter (table_name='links') as links
             from ducklake_table_info(current_database())",
        )?;
        if actual != [tables] {
            return Err("publication does not match the gold table UUIDs".into());
        }
        let sql = |table: &str| format!("from gold.{table} at (version => {version})");
        let mut snapshot = Self {
            version,
            types: BTreeMap::new(),
            records: HashMap::new(),
            entities: counts.entities,
            links: counts.links,
        };
        for Definition {
            type_id,
            kind,
            schema,
        } in query(catalog, &sql("ontology"))?
        {
            if schema.get("$id").and_then(Value::as_str) != Some(type_id.as_str())
                || schema.get("kind").and_then(Value::as_str) != Some(kind.as_str())
                || snapshot.types.insert(type_id.clone(), schema).is_some()
            {
                return Err(format!("invalid or duplicate ontology ID: {type_id}").into());
            }
        }
        for row in query::<EntityRow>(catalog, &sql("entities"))? {
            let id = identity(web, instance, &row.entity_type, &row.source_id)?;
            snapshot.insert(
                id,
                Record {
                    entity_type: row.entity_type,
                    properties: row.properties,
                    link: None,
                },
            )?;
        }
        if snapshot.types.len() != counts.ontology || snapshot.records.len() != counts.entities {
            return Err("ontology or entity count differs from publication".into());
        }
        for row in query::<LinkRow>(catalog, &sql("links"))? {
            let endpoint = |ty: &VersionedUrl, source: &str| -> Result<LinkEndpoint> {
                let entity_id = identity(web, instance, ty, source)?;
                if snapshot
                    .records
                    .get(&entity_id)
                    .is_none_or(|record| record.link.is_some())
                {
                    return Err(format!("missing endpoint: {entity_id}").into());
                }
                Ok(LinkEndpoint {
                    entity_id,
                    confidence: None,
                    provenance: PropertyProvenance::default(),
                })
            };
            let link = Link::Directed {
                source: endpoint(&row.left_type, &row.left_id)?,
                target: endpoint(&row.right_type, &row.right_id)?,
            };
            let source = format!(
                "{}::{}::{}::{}",
                row.left_type, row.left_id, row.right_type, row.right_id
            );
            let id = identity(web, instance, &row.link_type, &source)?;
            snapshot.insert(
                id,
                Record {
                    entity_type: row.link_type,
                    properties: row.properties,
                    link: Some(link),
                },
            )?;
        }
        if snapshot.records.len() - counts.entities != counts.links {
            return Err("link count differs from publication".into());
        }
        Ok(snapshot)
    }

    fn insert(&mut self, id: EntityId, record: Record) -> Result<()> {
        if !self
            .types
            .get(&record.entity_type.to_string())
            .is_some_and(|schema| schema["kind"] == "entityType")
        {
            return Err(format!("missing entity type: {}", record.entity_type).into());
        }
        if !record.properties.value.values().all(|property| matches!(property, PropertyWithMetadata::Value(value) if value.metadata.data_type_id.is_some())) {
            return Err(format!("expected typed scalar properties: {id}").into());
        }
        if self.records.insert(id, record).is_some() {
            return Err(format!("duplicate gold identity: {id}").into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_matches_existing_sap_orders() {
        let web = WebId::new(Uuid::nil());
        let ty = "https://hash.ai/@h/types/entity-type/sales-order/v/1"
            .parse()
            .expect("valid type URL");
        let id = identity(web, "sap-mock", &ty, "1000000001").expect("valid order");
        assert_eq!(
            id.entity_uuid.to_string(),
            "a46e1e8c-e359-5776-b033-a9b1b3aa2a51"
        );
        assert_ne!(
            id,
            identity(web, "another-source", &ty, "1000000001").expect("valid order")
        );
    }
}
