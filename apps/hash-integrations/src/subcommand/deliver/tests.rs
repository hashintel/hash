use super::*;

fn owned_entity() -> Entity {
    let timestamp = "2026-01-01T00:00:00Z";
    let interval =
        json!({"start":{"kind":"inclusive","limit":timestamp},"end":{"kind":"unbounded"}});
    let mut edition = json!(provenance("directory"));
    edition["createdById"] = json!(Uuid::nil());
    serde_json::from_value(json!({
        "properties": {},
        "metadata": {
            "recordId": {"entityId":format!("{}~{}", Uuid::nil(), Uuid::nil()),"editionId":Uuid::nil()},
            "temporalVersioning": {"transactionTime":interval,"decisionTime":interval},
            "entityTypeIds": ["https://example.org/types/entity-type/person/v/1"],
            "archived":false, "readOnly":true,
            "provenance": {"createdById":Uuid::nil(),"createdAtTransactionTime":timestamp,
                "createdAtDecisionTime":timestamp,"edition":edition}
        }
    })).expect("should deserialize an owned Graph edition")
}

#[test]
fn reconcile_retries_and_archives_only_owned_editions() {
    let mut entity = owned_entity();
    let id = entity.metadata.record_id.entity_id;
    let actor = ActorEntityUuid::new(Uuid::nil());
    let source = provenance("directory");
    let mut snapshot = Snapshot {
        version: 1,
        references: serde_json::from_value(
            json!({"entities":[],"links":[],"properties":[],"data":[]}),
        )
        .expect("should deserialize references"),
        records: HashMap::new(),
        entities: 0,
        links: 0,
    };
    let reconcile = |snapshot: &Snapshot, item: &Entity| {
        Plan::reconcile(
            snapshot,
            HashMap::from([(id, item.clone())]),
            actor,
            &source,
        )
        .expect("should reconcile the web")
    };
    assert_eq!(reconcile(&snapshot, &entity).counts(), [0, 0, 1]);
    entity.metadata.provenance.edition.provided = provenance("another-directory");
    assert_eq!(reconcile(&snapshot, &entity).counts(), [0; 3]);
    entity.metadata.provenance.edition.provided = source.clone();
    entity.metadata.archived = true;
    assert_eq!(reconcile(&snapshot, &entity).counts(), [0; 3]);

    snapshot.entities = 1;
    snapshot.records.insert(
        id,
        Record {
            entity_type: entity
                .metadata
                .entity_type_ids
                .iter()
                .next()
                .expect("should have one type")
                .clone(),
            properties: serde_json::from_value(json!({"value":{}}))
                .expect("should decode empty properties"),
            link: None,
        },
    );
    let restore = reconcile(&snapshot, &entity);
    assert_eq!(restore.counts(), [0, 1, 0]);
    assert_eq!(restore.entities.updates[0]["archived"], false);
    entity.metadata.archived = false;
    assert_eq!(
        reconcile(&snapshot, &entity).counts(),
        [0; 3],
        "retry should not rewrite a restored edition"
    );

    let key = "https://example.org/types/property-type/name/";
    entity.properties =
        serde_json::from_value(json!({(key): "former name"})).expect("should decode properties");
    let removal = reconcile(&snapshot, &entity);
    assert_eq!(
        removal.entities.updates[0]["properties"],
        json!([{"op":"remove","path":[key]}])
    );
}
