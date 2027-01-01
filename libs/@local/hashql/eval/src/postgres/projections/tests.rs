use std::path::PathBuf;

use hash_graph_postgres_store::store::postgres::query::{
    ExpressionNullability, FromItem, SelectStatement, SimpleSelect, Table, TableName,
    Transpile as _, table,
};
use insta::{Settings, assert_snapshot};

use super::{AuxiliaryProjections, EntityEditionColumns, Projections};

fn snapshot_settings() -> Settings {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut settings = Settings::clone_current();
    settings.set_snapshot_path(manifest_dir.join("tests/ui/postgres/authorization/projections"));
    settings.set_prepend_module_to_snapshot(false);
    settings
}

fn make_lateral(name: &'static str) -> FromItem<'static> {
    FromItem::Subquery {
        lateral: true,
        statement: Box::new(
            SelectStatement::builder()
                .select_clause(
                    SimpleSelect::builder()
                        .selects(vec![])
                        .from(
                            FromItem::table(Table::EntityTemporalMetadata)
                                .alias(TableName::from(name))
                                .build(),
                        )
                        .build(),
                )
                .build(),
        ),
        alias: Some(TableName::from(name)),
        column_aliases: Vec::new(),
    }
}

#[test]
fn build_from_base_only() {
    let projections = Projections::new();
    let from = projections.build_from(Vec::new());

    let mut settings = snapshot_settings();
    settings.set_description(format!("{projections:?}"));
    let _guard = settings.bind_to_scope();
    assert_snapshot!("build_from_base_only", from.transpile_to_string());
}

#[test]
fn build_from_with_entity_editions() {
    let mut projections = Projections::new();
    projections.entity_edition_columns(EntityEditionColumns::ALL);
    let from = projections.build_from(Vec::new());

    let mut settings = snapshot_settings();
    settings.set_description(format!("{projections:?}"));
    let _guard = settings.bind_to_scope();
    assert_snapshot!(
        "build_from_with_entity_editions",
        from.transpile_to_string()
    );
}

#[test]
fn build_from_with_entity_ids_and_editions() {
    let mut projections = Projections::new();
    projections.entity_ids();
    projections.entity_edition_columns(EntityEditionColumns::ALL);
    let from = projections.build_from(Vec::new());

    let mut settings = snapshot_settings();
    settings.set_description(format!("{projections:?}"));
    let _guard = settings.bind_to_scope();
    assert_snapshot!(
        "build_from_with_entity_ids_and_editions",
        from.transpile_to_string(),
    );
}

#[test]
fn build_from_editions_before_continuations() {
    let mut projections = Projections::new();
    projections.entity_edition_columns(EntityEditionColumns::ALL);

    let lateral = make_lateral("continuation_1");
    let from = projections.build_from(vec![lateral]);

    let mut settings = snapshot_settings();
    settings.set_description(format!("{projections:?}, 1 continuation lateral"));
    let _guard = settings.bind_to_scope();
    assert_snapshot!(
        "build_from_editions_before_continuations",
        from.transpile_to_string(),
    );
}

#[test]
fn build_joins_no_laterals_no_auth() {
    let base = Projections::new();
    let auxiliary = AuxiliaryProjections::new(&base);

    let from = FromItem::table(Table::EntityTemporalMetadata)
        .alias(Table::EntityTemporalMetadata.aliased_name(base.base_alias))
        .build();

    let result = auxiliary.build_joins(from.clone());
    assert_eq!(
        result.transpile_to_string(),
        from.transpile_to_string(),
        "empty auxiliary joins should leave FROM identical",
    );
}

#[test]
fn build_joins_before_laterals() {
    let base = Projections::new();
    let mut auxiliary = AuxiliaryProjections::new(&base);
    let cache = auxiliary.entity_edition_cache();
    assert_eq!(
        cache
            .column(&table::EntityEditionCache::BaseUrls)
            .info
            .nullability,
        ExpressionNullability::NonNull,
    );

    let core = FromItem::table(Table::EntityTemporalMetadata)
        .alias(Table::EntityTemporalMetadata.aliased_name(base.base_alias))
        .build();

    let lateral_1 = make_lateral("continuation_1");
    let lateral_2 = make_lateral("continuation_2");
    let from = core.cross_join(lateral_1).cross_join(lateral_2);

    let result = auxiliary.build_joins(from);

    let mut settings = snapshot_settings();
    settings.set_description(format!("{auxiliary:?}, 2 continuation laterals"));
    let _guard = settings.bind_to_scope();
    assert_snapshot!("build_joins_before_laterals", result.transpile_to_string(),);
}

#[test]
fn build_joins_no_laterals_with_auth() {
    let base = Projections::new();
    let mut auxiliary = AuxiliaryProjections::new(&base);
    auxiliary.entity_ids();
    let cache = auxiliary.entity_edition_cache();
    assert_eq!(
        cache
            .column(&table::EntityEditionCache::BaseUrls)
            .info
            .nullability,
        ExpressionNullability::NonNull,
    );

    let from = FromItem::table(Table::EntityTemporalMetadata)
        .alias(Table::EntityTemporalMetadata.aliased_name(base.base_alias))
        .build();

    let result = auxiliary.build_joins(from);

    let mut settings = snapshot_settings();
    settings.set_description(format!("{auxiliary:?}"));
    let _guard = settings.bind_to_scope();
    assert_snapshot!(
        "build_joins_no_laterals_with_auth",
        result.transpile_to_string(),
    );
}

#[test]
fn build_from_empty_editions() {
    let mut projections = Projections::new();
    projections.entity_edition_columns(EntityEditionColumns::EMPTY);

    let editions = projections
        .entity_editions
        .expect("registered entity_editions projection");
    assert!(editions.columns().is_empty());
    assert!(!editions.columns().needs_property_masking());

    let sql = projections.build_from(Vec::new()).transpile_to_string();
    assert!(
        sql.contains("SELECT 1") && sql.contains(r#"FROM "entity_editions" AS "ee""#),
        "zero-column entity_editions subquery should project `SELECT 1`: {sql}",
    );
    assert!(
        !sql.contains(r#""properties""#) && !sql.contains(r#""property_metadata""#),
        "zero-column entity_editions subquery should omit table columns: {sql}",
    );
}

#[test]
fn build_from_narrow_editions() {
    let mut projections = Projections::new();
    projections.entity_edition_column(table::EntityEditions::Archived);

    let editions = projections
        .entity_editions
        .expect("registered entity_editions projection");
    assert!(!editions.columns().needs_property_masking());

    let sql = projections.build_from(Vec::new()).transpile_to_string();
    assert!(
        sql.contains(r#""ee"."archived" AS "archived""#),
        "narrow entity_editions subquery should project requested column: {sql}",
    );
    assert!(
        !sql.contains(r#""properties""#),
        "narrow entity_editions subquery should omit unrequested `properties`: {sql}",
    );
    assert!(
        !sql.contains(r#""property_metadata""#),
        "narrow entity_editions subquery should omit unrequested `property_metadata`: {sql}",
    );
}

#[test]
fn edition_columns_masked_subsets() {
    let mut properties_only = Projections::new();
    properties_only.entity_edition_column(table::EntityEditions::Properties);
    let editions = properties_only
        .entity_editions
        .expect("registered entity_editions projection");
    assert!(editions.columns().needs_property_masking());
    let sql = properties_only.build_from(Vec::new()).transpile_to_string();
    assert!(
        sql.contains(r#""ee"."properties" AS "properties""#)
            && !sql.contains(r#""property_metadata""#),
        "properties-only projection should omit `property_metadata`: {sql}",
    );

    let mut metadata_only = Projections::new();
    metadata_only.entity_edition_column(table::EntityEditions::PropertyMetadata);
    let editions = metadata_only
        .entity_editions
        .expect("registered entity_editions projection");
    assert!(editions.columns().needs_property_masking());
    let sql = metadata_only.build_from(Vec::new()).transpile_to_string();
    assert!(
        sql.contains(r#""ee"."property_metadata" AS "property_metadata""#)
            && !sql.contains(r#""ee"."properties""#),
        "property_metadata-only projection should omit `properties`: {sql}",
    );

    let mut both_masked = properties_only;
    both_masked.entity_edition_column(table::EntityEditions::PropertyMetadata);
    let columns = both_masked
        .entity_editions
        .expect("registered entity_editions projection")
        .columns();
    assert!(columns.contains(table::EntityEditions::Properties));
    assert!(columns.contains(table::EntityEditions::PropertyMetadata));
    assert!(!columns.contains(table::EntityEditions::Archived));

    let mut whole_table = Projections::new();
    whole_table.entity_edition_columns(EntityEditionColumns::ALL);
    assert_eq!(
        whole_table
            .entity_editions
            .expect("registered entity_editions projection")
            .columns(),
        EntityEditionColumns::ALL,
    );
}

#[test]
fn build_joins_shared_cache() {
    let mut base = Projections::new();
    let base_cache = base.entity_edition_cache();
    base.entity_edition_column(table::EntityEditions::Properties);

    let mut auxiliary = AuxiliaryProjections::new(&base);
    let auxiliary_cache = auxiliary.entity_edition_cache();

    assert_eq!(auxiliary_cache.reference(), base_cache.reference());
    assert_eq!(
        auxiliary_cache
            .column(&table::EntityEditionCache::BaseUrls)
            .info
            .nullability,
        ExpressionNullability::Nullable,
    );
    assert!(auxiliary.entity_edition_cache.is_none());

    let from = base.build_from(Vec::new());
    let patched = auxiliary.build_joins(from.clone());
    let sql = patched.transpile_to_string();
    assert_eq!(sql, from.transpile_to_string());
    assert_eq!(sql.matches(r#""entity_edition_cache""#).count(), 1);

    let cache_position = sql
        .find(r#"LEFT OUTER JOIN "entity_edition_cache""#)
        .expect("should contain LEFT OUTER JOIN entity_edition_cache");
    let editions_position = sql
        .find("CROSS JOIN LATERAL")
        .expect("should contain CROSS JOIN LATERAL entity_editions");
    assert!(cache_position < editions_position);
}
