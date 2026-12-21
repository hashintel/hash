//! Read-only preflight. HASH API migrations own the system ontology.

use alloc::collections::BTreeSet;

use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};
use type_system::ontology::VersionedUrl;

use super::{
    Result,
    graph::{Graph, current},
};

#[derive(Deserialize)]
pub(super) struct LinkTypes {
    pub link: VersionedUrl,
    pub left: VersionedUrl,
    pub right: VersionedUrl,
}

#[derive(Deserialize)]
pub(super) struct References {
    pub entities: BTreeSet<VersionedUrl>,
    pub links: Vec<LinkTypes>,
    properties: BTreeSet<VersionedUrl>,
    pub data: BTreeSet<VersionedUrl>,
}

fn check_page(results: &[Value], expected: &[String]) -> Result<()> {
    for id in expected {
        if !results
            .iter()
            .any(|item| item.pointer("/schema/$id").and_then(Value::as_str) == Some(id.as_str()))
        {
            return Err(format!(
                "Graph type missing or inaccessible: {id}; check HASH API migrations and actor \
                 permissions"
            )
            .into());
        }
    }
    Ok(())
}

impl References {
    pub(super) async fn check(&self, graph: &Graph) -> Result<()> {
        let mut entity_types = self.entities.clone();
        for link in &self.links {
            entity_types.extend([link.link.clone(), link.left.clone(), link.right.clone()]);
        }
        for (path, field, types) in [
            ("entity-types", "entityTypes", &entity_types),
            ("property-types", "propertyTypes", &self.properties),
            ("data-types", "dataTypes", &self.data),
        ] {
            let ids = types.iter().map(ToString::to_string).collect::<Vec<_>>();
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
                check_page(results, chunk)?;
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requires_exact_versions_without_comparing_definitions() {
        let id = "https://example.org/types/entity-type/person/v/1";
        let page = [json!({"schema":{"$id":id,"title":"Person"}})];
        check_page(&page, &[id.to_owned()]).expect("exact type present");
        let missing = id.replace("/v/1", "/v/2");
        let error =
            check_page(&page, &[id.to_owned(), missing.clone()]).expect_err("wrong version");
        assert!(error.to_string().contains(&missing));
    }
}
