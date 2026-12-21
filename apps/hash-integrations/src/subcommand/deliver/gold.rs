//! Read one tested snapshot, never the latest rows.

use alloc::collections::BTreeMap;
use std::{collections::HashMap, env, fs, path::Path, process::Command};

use serde::{Deserialize, de::DeserializeOwned};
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

use super::{Result, ontology::References};

#[derive(Deserialize)]
struct Publication {
    instance: String,
    version: u64,
    tables: BTreeMap<String, Uuid>,
    counts: Counts,
    references: References,
}

#[derive(Deserialize)]
struct Counts {
    entities: usize,
    links: usize,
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
    pub references: References,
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
    let mut command = Command::new("duckdb");
    command.args([
        "-no-agent",
        "-no-init",
        "-readonly",
        "-bail",
        "-noheader",
        "-list",
    ]);
    if env::var_os("DBT_ENV_SECRET_S3_KEY").is_some() {
        // CREATE SECRET returns a boolean. Keep it out of the JSON row stream.
        command.args([
            "-cmd",
            ".mode trash",
            "-cmd",
            include_str!("../../../minio.sql"),
            "-cmd",
            ".mode list",
        ]);
    }
    let result = command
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
            instance: published_instance,
            version,
            tables,
            counts,
            references,
        } = serde_json::from_slice(&fs::read(publication)?)?;
        if instance != published_instance {
            return Err("integration instance does not match the publication".into());
        }
        // A failed rebuild may have replaced either table since publication.
        // DuckLake's metadata intervals are inclusive at the start, exclusive at the end.
        let actual: Vec<BTreeMap<String, Uuid>> = query(
            catalog,
            &format!(
                "select max(table_uuid) filter (table_name='entities') as entities,
                    max(table_uuid) filter (table_name='links') as links
             from query_table('__ducklake_metadata_' || current_database() || \
                 '.main.ducklake_table') t
             join query_table('__ducklake_metadata_' || current_database() || \
                 '.main.ducklake_schema') s using (schema_id)
             where s.schema_name = 'gold'
               and s.begin_snapshot <= {version} and (s.end_snapshot is null or s.end_snapshot > \
                 {version})
               and t.begin_snapshot <= {version} and (t.end_snapshot is null or t.end_snapshot > \
                 {version})"
            ),
        )?;
        if actual != [tables] {
            return Err("publication does not match the gold table UUIDs".into());
        }
        let sql = |table: &str| format!("from gold.{table} at (version => {version})");
        let mut snapshot = Self {
            version,
            references,
            records: HashMap::new(),
            entities: counts.entities,
            links: counts.links,
        };
        for row in query::<EntityRow>(catalog, &sql("entities"))? {
            if !snapshot.references.entities.contains(&row.entity_type) {
                return Err(format!("undeclared entity type: {}", row.entity_type).into());
            }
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
        if snapshot.records.len() != counts.entities {
            return Err("entity count differs from publication".into());
        }
        for row in query::<LinkRow>(catalog, &sql("links"))? {
            if !snapshot.references.links.iter().any(|types| {
                types.link == row.link_type
                    && types.left == row.left_type
                    && types.right == row.right_type
            }) {
                return Err(format!("undeclared link or endpoints: {}", row.link_type).into());
            }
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
        for property in record.properties.value.values() {
            let PropertyWithMetadata::Value(value) = property else {
                return Err(format!("expected scalar properties: {id}").into());
            };
            let data_type = value
                .metadata
                .data_type_id
                .as_ref()
                .ok_or_else(|| format!("missing data type: {id}"))?;
            self.references.data.insert(data_type.clone());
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
    fn identity_is_stable_and_scoped_to_the_integration() {
        let web = WebId::new(Uuid::nil());
        let ty = "https://example.org/types/entity-type/person/v/1"
            .parse()
            .expect("valid type URL");
        let id = identity(web, "directory", &ty, "person-42").expect("valid ID");
        assert_eq!(
            id.entity_uuid.to_string(),
            "e5affafd-2fab-5472-bdbd-e2babf838d2a"
        );
        assert_ne!(
            id,
            identity(web, "another-source", &ty, "person-42").expect("valid ID")
        );
    }
}
