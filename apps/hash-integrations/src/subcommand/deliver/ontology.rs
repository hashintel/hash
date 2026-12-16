//! Check every existing version before writing anything. Supply pinned external
//! schemas in dependency order; never fetch definitions from vendor URLs.

use alloc::collections::{BTreeMap, BTreeSet};

use reqwest::Method;
use serde_json::{Value, json};
use type_system::{
    knowledge::entity::provenance::ProvidedEntityEditionProvenance,
    ontology::{
        OntologyTypeSchema, data_type::DataType, entity_type::EntityType,
        property_type::PropertyType,
    },
};

use super::{
    Result,
    graph::{Graph, current},
};

type Definitions = BTreeMap<String, Value>;

fn route(schema: &Value) -> Result<(&'static str, &'static str)> {
    match schema["kind"].as_str() {
        Some("dataType") => Ok(("data-types", "dataTypes")),
        Some("propertyType") => Ok(("property-types", "propertyTypes")),
        Some("entityType") => Ok(("entity-types", "entityTypes")),
        _ => Err("unrecognized ontology kind".into()),
    }
}

// Use Graph's own traversal: link types are keys of `links`, not `$ref`s.
fn dependencies(schema: &Value) -> Result<Vec<String>> {
    fn refs(schema: &impl OntologyTypeSchema) -> Vec<String> {
        schema
            .references()
            .iter()
            .map(|reference| reference.url().to_string())
            .collect()
    }
    Ok(match schema.get("kind").and_then(Value::as_str) {
        Some("dataType") => refs(&serde_json::from_value::<DataType>(schema.clone())?),
        Some("propertyType") => refs(&serde_json::from_value::<PropertyType>(schema.clone())?),
        Some("entityType") => refs(&serde_json::from_value::<EntityType>(schema.clone())?),
        _ => return Err("unrecognized ontology kind".into()),
    })
}

fn ordered<'a>(types: &'a Definitions, mut missing: BTreeSet<&'a str>) -> Result<Vec<&'a str>> {
    let mut dependencies_by_id = BTreeMap::new();
    for &id in &missing {
        let mut refs = BTreeSet::new();
        for reference in dependencies(&types[id])? {
            let (key, _) = types
                .get_key_value(&reference)
                .ok_or_else(|| format!("missing {reference} required by {id}"))?;
            refs.insert(key.as_str());
        }
        dependencies_by_id.insert(id, refs);
    }
    let mut order = Vec::new();
    while !missing.is_empty() {
        let ready = missing
            .iter()
            .copied()
            .filter(|id| {
                dependencies_by_id
                    .get(id)
                    .is_some_and(|refs| refs.is_disjoint(&missing))
            })
            .collect::<Vec<_>>();
        if ready.is_empty() {
            return Err("cannot provision cyclic external ontology references individually".into());
        }
        for id in ready {
            missing.remove(id);
            order.push(id);
        }
    }
    Ok(order)
}

async fn missing<'a>(graph: &Graph, types: &'a Definitions) -> Result<BTreeSet<&'a str>> {
    let mut groups = BTreeMap::new();
    for (id, schema) in types {
        groups
            .entry(route(schema)?)
            .or_insert_with(Vec::new)
            .push(id.as_str());
    }
    let mut absent = BTreeSet::new();
    for ((path, field), ids) in groups {
        for chunk in ids.chunks(32) {
            let filters = chunk
                .iter()
                .map(|id| json!({"equal":[{"path":["versionedUrl"]},{"parameter":id}]}))
                .collect::<Vec<_>>();
            let page: Value = graph
                .request(
                    Method::POST,
                    &format!("{path}/query"),
                    &json!({
                        "filter":{"any":filters}, "limit":chunk.len(), "temporalAxes":current()
                    }),
                )
                .await?;
            let results = page
                .get(field)
                .and_then(Value::as_array)
                .ok_or("missing Graph ontology query results")?;
            for &id in chunk {
                match results
                    .iter()
                    .filter_map(|item| item.get("schema"))
                    .find(|schema| schema.get("$id").and_then(Value::as_str) == Some(id))
                {
                    Some(schema) if schema != &types[id] => {
                        return Err(format!("conflicting ontology definition: {id}").into());
                    }
                    Some(_) => {}
                    None => {
                        absent.insert(id);
                    }
                }
            }
        }
    }
    Ok(absent)
}

pub(super) async fn ensure(
    graph: &Graph,
    types: &Definitions,
    provenance: &ProvidedEntityEditionProvenance,
    verify_only: bool,
) -> Result<usize> {
    let absent = missing(graph, types).await?;
    if absent.is_empty() {
        return Ok(0);
    }
    if verify_only {
        return Err(format!("{} missing Graph types", absent.len()).into());
    }
    let order = ordered(types, absent)?;
    for &id in &order {
        let schema = &types[id];
        let (path, _) = route(schema)?;
        let body = if path == "data-types" {
            json!({"schema":schema, "provenance":provenance, "conversions":{}})
        } else {
            json!({"schema":schema, "provenance":provenance})
        };
        graph
            .request::<Value>(Method::POST, &format!("{path}/load"), &body)
            .await
            .map_err(|error| format!("could not provision {id}: {error}"))?;
    }
    if !missing(graph, types).await?.is_empty() {
        return Err("ontology read-back incomplete".into());
    }
    Ok(order.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn link_type_keys_are_dependencies_even_without_a_ref() {
        let link = "https://hash.ai/@h/types/entity-type/stored-at/v/1";
        let batch = json!({
            "$schema":"https://blockprotocol.org/types/modules/graph/0.3/schema/entity-type",
            "$id":"https://hash.ai/@h/types/entity-type/batch/v/1", "kind":"entityType",
            "type":"object", "title":"Batch", "description":"Test batch", "properties":{},
            "links":{(link):{"type":"array","items":{}}}
        });
        assert_eq!(dependencies(&batch).expect("valid entity type"), [link]);
    }
}
