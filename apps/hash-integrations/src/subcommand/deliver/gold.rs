//! Read one tested snapshot, never the latest rows.

use alloc::collections::BTreeMap;
use std::{collections::HashMap, env, fs, path::Path};

use duckdb::{AccessMode, Config, Connection};
use serde::Deserialize;
use type_system::{
    knowledge::{
        entity::{EntityId, Link, id::EntityUuid},
        property::PropertyObjectWithMetadata,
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

fn open_catalog(catalog: &Path) -> Result<Connection> {
    let shared = catalog == Path::new("postgres:");
    let location = if shared {
        for name in ["PGHOST", "PGDATABASE"] {
            if env::var(name)?.is_empty() {
                return Err(format!("missing {name} for PostgreSQL catalog").into());
            }
        }
        // libpq reads connection credentials directly from the environment.
        String::from("ducklake:postgres:")
    } else {
        let path = catalog.canonicalize()?;
        let path = path.to_str().ok_or("invalid catalog path")?;
        format!("ducklake:{path}")
    };
    let connection = Connection::open_with_flags(
        location,
        Config::default().access_mode(AccessMode::ReadOnly)?,
    )?;
    if shared || env::var_os("DBT_ENV_SECRET_S3_KEY").is_some() {
        let setting = |name, default: &str| {
            env::var(name)
                .ok()
                .filter(|value| !value.is_empty())
                .unwrap_or_else(|| default.to_owned())
        };
        let (endpoint, tls, region, bucket) = if shared {
            (
                setting("HASH_S3_ENDPOINT", "s3.amazonaws.com"),
                setting("HASH_S3_USE_SSL", "true"),
                setting("AWS_REGION", "us-east-1"),
                setting("HASH_S3_BUCKET", "hash-integrations"),
            )
        } else {
            (
                setting("HASH_MINIO_ENDPOINT", "127.0.0.1:9000"),
                String::from("false"),
                String::from("us-east-1"),
                String::from("hash-integrations"),
            )
        };
        // getenv() is CLI-only. Bind the values instead of embedding credentials in SQL.
        connection.execute_batch("LOAD httpfs")?;
        connection.execute(
            "SET VARIABLE minio = [?, ?, ?, ?, ?, ?]",
            [
                env::var("DBT_ENV_SECRET_S3_KEY")?,
                env::var("DBT_ENV_SECRET_S3_SECRET")?,
                endpoint,
                tls,
                region,
                format!("s3://{bucket}/"),
            ],
        )?;
        connection.execute_batch(
            "CREATE TEMPORARY SECRET hash_minio (
                TYPE s3, KEY_ID (getvariable('minio')[1]), SECRET (getvariable('minio')[2]),
                ENDPOINT (getvariable('minio')[3]), URL_STYLE 'path',
                USE_SSL (getvariable('minio')[4]::BOOLEAN), REGION (getvariable('minio')[5]),
                SCOPE (getvariable('minio')[6])
            ); RESET VARIABLE minio;",
        )?;
    }
    Ok(connection)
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
        let connection = open_catalog(catalog)?;
        let actual = connection.query_row(
            "select cast(max(table_uuid) filter (table_name='entities') as varchar),
                    cast(max(table_uuid) filter (table_name='links') as varchar)
             from query_table('__ducklake_metadata_' || current_database() || \
             '.main.ducklake_table') t
             join query_table('__ducklake_metadata_' || current_database() || \
             '.main.ducklake_schema') s using (schema_id)
             where s.schema_name = 'gold'
               and s.begin_snapshot <= $1 and (s.end_snapshot is null or s.end_snapshot > $1)
               and t.begin_snapshot <= $1 and (t.end_snapshot is null or t.end_snapshot > $1)",
            [version],
            |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)),
        )?;
        if tables.len() != 2
            || tables.get("entities") != Some(&Uuid::parse_str(&actual.0)?)
            || tables.get("links") != Some(&Uuid::parse_str(&actual.1)?)
        {
            return Err("publication does not match the gold table UUIDs".into());
        }
        let mut snapshot = Self {
            version,
            references,
            records: HashMap::new(),
            entities: counts.entities,
            links: counts.links,
        };
        snapshot.read_records(&connection, web)?;
        Ok(snapshot)
    }

    fn read_records(&mut self, connection: &Connection, web: WebId) -> Result<()> {
        // Read entities first so every link must resolve within this publication.
        // AT requires a constant, so interpolate only the parsed u64 snapshot ID.
        for (query, expected, links) in [
            (
                "select entity_uuid::varchar, entity_type, properties::varchar from gold.entities",
                self.entities,
                false,
            ),
            (
                "select entity_uuid::varchar, link_type, properties::varchar, link_data::varchar \
                 from gold.links",
                self.links,
                true,
            ),
        ] {
            let before = self.records.len();
            let mut statement =
                connection.prepare(&format!("{query} at (version => {})", self.version))?;
            let mut rows = statement.query([])?;
            while let Some(row) = rows.next()? {
                let id = EntityId {
                    web_id: web,
                    entity_uuid: EntityUuid::new(Uuid::parse_str(&row.get::<_, String>(0)?)?),
                    draft_id: None,
                };
                let entity_type = row.get::<_, String>(1)?.parse()?;
                let properties = serde_json::from_str(&row.get::<_, String>(2)?)?;
                let link = if links {
                    let mut link = serde_json::from_str(&row.get::<_, String>(3)?)?;
                    self.bind_link(web, &entity_type, &mut link)?;
                    Some(link)
                } else {
                    if !self.references.entities.contains(&entity_type) {
                        return Err(format!("undeclared entity type: {entity_type}").into());
                    }
                    None
                };
                let record = Record {
                    entity_type,
                    properties,
                    link,
                };
                if self.records.insert(id, record).is_some() {
                    return Err(format!("duplicate gold identity: {id}").into());
                }
            }
            if self.records.len() - before != expected {
                return Err("gold row count differs from publication".into());
            }
        }
        Ok(())
    }

    fn bind_link(&self, web: WebId, link_type: &VersionedUrl, link: &mut Link) -> Result<()> {
        let bind = |id: &mut EntityId| -> Result<&VersionedUrl> {
            if id.web_id != WebId::new(Uuid::nil()) || id.draft_id.is_some() {
                return Err(format!("expected unbound, non-draft endpoint: {id}").into());
            }
            id.web_id = web;
            let Some(record) = self.records.get(id).filter(|record| record.link.is_none()) else {
                return Err(format!("missing endpoint: {id}").into());
            };
            Ok(&record.entity_type)
        };
        let Link::Directed { source, target } = link;
        let left = bind(&mut source.entity_id)?;
        let right = bind(&mut target.entity_id)?;
        if !self
            .references
            .links
            .iter()
            .any(|types| &types.link == link_type && &types.left == left && &types.right == right)
        {
            return Err(format!("undeclared link or endpoints: {link_type}").into());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // Independent compatibility oracle for the UUIDs dbt publishes.
    fn identity(web: WebId, instance: &str, ty: &str, source: &str) -> EntityId {
        const NAMESPACE: Uuid = Uuid::from_u128(0xD6E2_C7A1_F84B_4E3A_9C0D_5B7F_1E3A_2D4C);
        let name = format!("{instance}::{ty}::{source}");
        EntityId {
            web_id: web,
            entity_uuid: EntityUuid::new(Uuid::new_v5(&NAMESPACE, name.as_bytes())),
            draft_id: None,
        }
    }

    #[test]
    #[ignore = "requires a published directory fixture and the DuckLake extension"]
    fn read_directory_snapshot() {
        let workspace =
            env::var("HASH_DBT_TEST_WORKSPACE").expect("should specify a directory fixture");
        let workspace = Path::new(&workspace);
        let web = WebId::new(Uuid::from_u128(42));
        // Reopening exercises teardown as well as reading a pinned version.
        for _ in 0..2 {
            let snapshot = Snapshot::read(
                &workspace.join("graph.ducklake"),
                &workspace.join("published.json"),
                web,
                "directory",
            )
            .expect("should read the published snapshot");
            assert_eq!(
                snapshot.records.len(),
                5,
                "should read all directory records"
            );
            let person = "https://hash.ai/@h/types/entity-type/person/v/1";
            let team = "https://hash.ai/@h/types/entity-type/institution/v/1";
            let affiliation = "https://hash.ai/@h/types/entity-type/affiliated-with/v/1";
            let alice = identity(web, "directory", person, "1");
            let engineering = identity(web, "directory", team, "Engineering");
            let membership = identity(
                web,
                "directory",
                affiliation,
                &format!("{person}::1::{team}::Engineering"),
            );
            let record = snapshot.records.get(&alice).expect("should find Alice");
            let properties = serde_json::to_value(&record.properties)
                .expect("should serialize Alice's properties");
            assert_eq!(
                properties["value"]
                    ["https://blockprotocol.org/@blockprotocol/types/property-type/name/"]["value"],
                "Alice"
            );
            assert!(
                matches!(
                    snapshot.records.get(&membership).and_then(|record| record.link.as_ref()),
                    Some(Link::Directed { source, target })
                        if source.entity_id == alice && target.entity_id == engineering
                ),
                "should bind both endpoints of Alice's original membership to the destination web"
            );
        }
    }

    #[test]
    fn rejects_prebound_draft_and_missing_link_endpoints() {
        let web = WebId::new(Uuid::from_u128(42));
        let snapshot = Snapshot {
            version: 1,
            references: serde_json::from_str(
                r#"{"entities":[],"links":[],"properties":[],"data":[]}"#,
            )
            .expect("should deserialize references"),
            records: HashMap::new(),
            entities: 0,
            links: 0,
        };
        let link_type = "https://example.org/types/entity-type/member/v/1"
            .parse()
            .expect("should parse the link type");
        let unbound = format!("{}~{}", Uuid::nil(), Uuid::from_u128(1));
        for (endpoint, reason) in [
            (format!("{web}~{}", Uuid::from_u128(1)), "expected unbound"),
            (
                format!("{unbound}~{}", Uuid::from_u128(2)),
                "expected unbound",
            ),
            (unbound.clone(), "missing endpoint"),
        ] {
            let mut link = serde_json::from_value(serde_json::json!({
                "leftEntityId": endpoint, "rightEntityId": unbound
            }))
            .expect("should decode link data");
            let error = snapshot
                .bind_link(web, &link_type, &mut link)
                .expect_err("should reject the endpoint before delivery");
            assert!(error.to_string().contains(reason), "{error}");
        }
    }

    #[test]
    fn identity_is_stable_and_scoped_to_the_integration() {
        let web = WebId::new(Uuid::nil());
        let ty = "https://example.org/types/entity-type/person/v/1";
        let id = identity(web, "directory", ty, "person-42");
        assert_eq!(
            id.entity_uuid.to_string(),
            "e5affafd-2fab-5472-bdbd-e2babf838d2a"
        );
        assert_ne!(id, identity(web, "another-source", ty, "person-42"));
    }
}
