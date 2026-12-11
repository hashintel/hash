//! Verifies hand-maintained schema facts in the query compiler against the live database.
#![expect(
    unreachable_pub,
    reason = "the shared test helper is included via `#[path]` and used by multiple test crates"
)]

use core::assert_matches;

use hash_graph_postgres_store::store::{
    AsClient as _,
    postgres::query::{
        Column, DatabaseColumn, Nullability, ReferenceTable, Table, TableName, Transpile as _,
        table::{
            DataTypeConversionAggregation, DataTypeConversions, DataTypeEmbeddings,
            DataTypeInheritsFrom, DataTypes, EntityDrafts, EntityEdge, EntityEditionCache,
            EntityEditions, EntityEmbeddings, EntityHasLeftEntity, EntityHasRightEntity, EntityIds,
            EntityIsOfType, EntityTemporalMetadata, EntityTypeConstrainsLinkDestinationsOn,
            EntityTypeConstrainsLinksOn, EntityTypeConstrainsPropertiesOn, EntityTypeEmbeddings,
            EntityTypeInheritsFrom, EntityTypes, OntologyAdditionalMetadata,
            OntologyExternalMetadata, OntologyIds, OntologyOwnedMetadata, OntologyTemporalMetadata,
            OwnedOntologyMetadata, PropertyTypeConstrainsPropertiesOn,
            PropertyTypeConstrainsValuesOn, PropertyTypeEmbeddings, PropertyTypes,
        },
    },
};
use tokio_postgres::Client;

#[path = "common/mod.rs"]
mod common;

async fn assert_relation_columns<C>(client: &Client, table: Table, columns: &[C])
where
    C: DatabaseColumn<'static> + Sync,
{
    let rendered_table = TableName::from(table).transpile_to_string();
    let table_name = rendered_table.trim_matches('"');

    let table_row = client
        .query_opt(
            "SELECT table_type FROM information_schema.tables
             WHERE table_schema = 'public' AND table_name = $1",
            &[&table_name],
        )
        .await
        .expect("the relation lookup should succeed")
        .unwrap_or_else(|| panic!("relation `{table_name}` does not exist in `public`"));

    let table_type: &str = table_row.get(0);
    assert_matches!(
        table_type,
        "BASE TABLE" | "VIEW",
        "unexpected `table_type = {table_type}` for `{table_name}`"
    );

    for column in columns {
        let rendered_column = column.name().transpile_to_string();
        let column_name = rendered_column.trim_matches('"');

        let row = client
            .query_opt(
                "SELECT is_nullable FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = $1 AND column_name = $2",
                &[&table_name, &column_name],
            )
            .await
            .expect("the column lookup should succeed")
            .unwrap_or_else(|| {
                panic!(
                    "`{table_name}.{column_name}` does not exist in `information_schema.columns`"
                )
            });

        // PostgreSQL reports `is_nullable = 'YES'` for view columns in `information_schema.columns`
        // because views carry no catalog `attnotnull` flag. Base tables enforce exact
        // bidirectional agreement with `DatabaseColumn::nullability`.
        if table_type == "BASE TABLE" {
            let actual_is_nullable: &str = row.get(0);
            let expected_is_nullable = if column.nullability().is_non_null() {
                "NO"
            } else {
                "YES"
            };
            assert_eq!(
                actual_is_nullable,
                expected_is_nullable,
                "`{table_name}.{column_name}` reports `is_nullable = {actual_is_nullable}` in \
                 `information_schema.columns`, disagreeing with `DatabaseColumn::nullability() = \
                 {:?}`",
                column.nullability()
            );
        }
    }
}

#[expect(
    clippy::too_many_lines,
    reason = "exhaustively verifies every base-table and view column enum in `query::table` \
              against live `information_schema`"
)]
#[tokio::test]
async fn schema_column_nullability() {
    let database = common::DatabaseTestWrapper::new().await;
    let client = database.connection.as_client();

    assert_relation_columns(
        client,
        Table::OntologyIds,
        &[
            OntologyIds::OntologyId,
            OntologyIds::BaseUrl,
            OntologyIds::Version,
        ],
    )
    .await;
    // `OntologyIds::LatestVersion` is a synthetic window-CTE projection rather than a stored
    // table column, and stays conservatively `Nullable`.
    assert_eq!(
        OntologyIds::LatestVersion.nullability(),
        Nullability::Nullable
    );
    assert!(!Column::from(OntologyIds::LatestVersion).is_non_null());
    assert!(Column::from(OntologyIds::Version).is_non_null());

    assert_relation_columns(
        client,
        Table::OntologyTemporalMetadata,
        &[
            OntologyTemporalMetadata::OntologyId,
            OntologyTemporalMetadata::TransactionTime,
            OntologyTemporalMetadata::Provenance,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::OntologyOwnedMetadata,
        &[
            OntologyOwnedMetadata::OntologyId,
            OntologyOwnedMetadata::WebId,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::OntologyOwnedMetadata,
        &[
            OwnedOntologyMetadata::OntologyId,
            OwnedOntologyMetadata::WebId,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::OntologyExternalMetadata,
        &[
            OntologyExternalMetadata::OntologyId,
            OntologyExternalMetadata::FetchedAt,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::OntologyAdditionalMetadata,
        &[
            OntologyAdditionalMetadata::OntologyId,
            OntologyAdditionalMetadata::AdditionalMetadata,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::DataTypes,
        &[
            DataTypes::OntologyId,
            DataTypes::Schema,
            DataTypes::ClosedSchema,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::DataTypeEmbeddings,
        &[
            DataTypeEmbeddings::OntologyId,
            DataTypeEmbeddings::Embedding,
            DataTypeEmbeddings::UpdatedAtTransactionTime,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::DataTypeConversions,
        &[
            DataTypeConversions::SourceDataTypeOntologyId,
            DataTypeConversions::TargetDataTypeBaseUrl,
            DataTypeConversions::Into,
            DataTypeConversions::From,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::DataTypeConversionAggregation,
        &[
            DataTypeConversionAggregation::SourceDataTypeOntologyId,
            DataTypeConversionAggregation::TargetDataTypeBaseUrls,
            DataTypeConversionAggregation::Intos,
            DataTypeConversionAggregation::Froms,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::PropertyTypes,
        &[PropertyTypes::OntologyId, PropertyTypes::Schema],
    )
    .await;
    assert_relation_columns(
        client,
        Table::PropertyTypeEmbeddings,
        &[
            PropertyTypeEmbeddings::OntologyId,
            PropertyTypeEmbeddings::Embedding,
            PropertyTypeEmbeddings::UpdatedAtTransactionTime,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityTypes,
        &[
            EntityTypes::OntologyId,
            EntityTypes::Schema,
            EntityTypes::ClosedSchema,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityTypeEmbeddings,
        &[
            EntityTypeEmbeddings::OntologyId,
            EntityTypeEmbeddings::Embedding,
            EntityTypeEmbeddings::EmbeddingBits,
            EntityTypeEmbeddings::UpdatedAtTransactionTime,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityIds,
        &[
            EntityIds::WebId,
            EntityIds::EntityUuid,
            EntityIds::Provenance,
            EntityIds::ReadOnly,
            EntityIds::CreatedById,
            EntityIds::CreatedAtTransactionTime,
            EntityIds::CreatedAtDecisionTime,
            EntityIds::DeletedById,
            EntityIds::DeletedAtTransactionTime,
            EntityIds::DeletedAtDecisionTime,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityDrafts,
        &[
            EntityDrafts::WebId,
            EntityDrafts::EntityUuid,
            EntityDrafts::DraftId,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityTemporalMetadata,
        &[
            EntityTemporalMetadata::WebId,
            EntityTemporalMetadata::EntityUuid,
            EntityTemporalMetadata::DraftId,
            EntityTemporalMetadata::EditionId,
            EntityTemporalMetadata::DecisionTime,
            EntityTemporalMetadata::TransactionTime,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityEditions,
        &[
            EntityEditions::EditionId,
            EntityEditions::Properties,
            EntityEditions::Archived,
            EntityEditions::Confidence,
            EntityEditions::Provenance,
            EntityEditions::PropertyMetadata,
            EntityEditions::CreatedById,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityEditionCache,
        &[
            EntityEditionCache::EntityEditionId,
            EntityEditionCache::DirectTypes,
            EntityEditionCache::Labels,
            EntityEditionCache::LabelProperties,
            EntityEditionCache::TypeTitles,
            EntityEditionCache::BaseUrls,
            EntityEditionCache::Versions,
            EntityEditionCache::VersionedUrls,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityEmbeddings,
        &[
            EntityEmbeddings::WebId,
            EntityEmbeddings::EntityUuid,
            EntityEmbeddings::DraftId,
            EntityEmbeddings::Embedding,
            EntityEmbeddings::EmbeddingBits,
            EntityEmbeddings::Property,
            EntityEmbeddings::UpdatedAtTransactionTime,
            EntityEmbeddings::UpdatedAtDecisionTime,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::EntityEdge,
        &[
            EntityEdge::SourceWebId,
            EntityEdge::SourceEntityUuid,
            EntityEdge::TargetWebId,
            EntityEdge::TargetEntityUuid,
            EntityEdge::Kind,
            EntityEdge::Direction,
            EntityEdge::Provenance,
            EntityEdge::Confidence,
        ],
    )
    .await;

    // Direct base reference tables (`inheritance_depth: None`, stored without the synthetic depth
    // column) and their transitive views (`inheritance_depth: Some(0)`).
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::DataTypeInheritsFrom {
            inheritance_depth: None,
        }),
        &[
            DataTypeInheritsFrom::SourceDataTypeOntologyId,
            DataTypeInheritsFrom::TargetDataTypeOntologyId,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::DataTypeInheritsFrom {
            inheritance_depth: Some(0),
        }),
        &[
            DataTypeInheritsFrom::SourceDataTypeOntologyId,
            DataTypeInheritsFrom::TargetDataTypeOntologyId,
            DataTypeInheritsFrom::Depth,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::PropertyTypeConstrainsValuesOn),
        &[
            PropertyTypeConstrainsValuesOn::SourcePropertyTypeOntologyId,
            PropertyTypeConstrainsValuesOn::TargetDataTypeOntologyId,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::PropertyTypeConstrainsPropertiesOn),
        &[
            PropertyTypeConstrainsPropertiesOn::SourcePropertyTypeOntologyId,
            PropertyTypeConstrainsPropertiesOn::TargetPropertyTypeOntologyId,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityTypeConstrainsPropertiesOn {
            inheritance_depth: Some(0),
        }),
        &[
            EntityTypeConstrainsPropertiesOn::SourceEntityTypeOntologyId,
            EntityTypeConstrainsPropertiesOn::TargetPropertyTypeOntologyId,
            EntityTypeConstrainsPropertiesOn::InheritanceDepth,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityTypeInheritsFrom {
            inheritance_depth: Some(0),
        }),
        &[
            EntityTypeInheritsFrom::SourceEntityTypeOntologyId,
            EntityTypeInheritsFrom::TargetEntityTypeOntologyId,
            EntityTypeInheritsFrom::Depth,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityTypeConstrainsLinksOn {
            inheritance_depth: Some(0),
        }),
        &[
            EntityTypeConstrainsLinksOn::SourceEntityTypeOntologyId,
            EntityTypeConstrainsLinksOn::TargetEntityTypeOntologyId,
            EntityTypeConstrainsLinksOn::InheritanceDepth,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityTypeConstrainsLinkDestinationsOn {
            inheritance_depth: Some(0),
        }),
        &[
            EntityTypeConstrainsLinkDestinationsOn::SourceEntityTypeOntologyId,
            EntityTypeConstrainsLinkDestinationsOn::TargetEntityTypeOntologyId,
            EntityTypeConstrainsLinkDestinationsOn::InheritanceDepth,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityIsOfType {
            inheritance_depth: Some(0),
        }),
        &[
            EntityIsOfType::EntityEditionId,
            EntityIsOfType::EntityTypeOntologyId,
            EntityIsOfType::InheritanceDepth,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityHasLeftEntity),
        &[
            EntityHasLeftEntity::WebId,
            EntityHasLeftEntity::EntityUuid,
            EntityHasLeftEntity::LeftEntityWebId,
            EntityHasLeftEntity::LeftEntityUuid,
            EntityHasLeftEntity::Confidence,
            EntityHasLeftEntity::Provenance,
        ],
    )
    .await;
    assert_relation_columns(
        client,
        Table::Reference(ReferenceTable::EntityHasRightEntity),
        &[
            EntityHasRightEntity::WebId,
            EntityHasRightEntity::EntityUuid,
            EntityHasRightEntity::RightEntityWebId,
            EntityHasRightEntity::RightEntityUuid,
            EntityHasRightEntity::Confidence,
            EntityHasRightEntity::Provenance,
        ],
    )
    .await;
}
