use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    ColumnName, Constant, Correlation, Expression, FromItem, Function, PostgresType,
    SelectExpression, SimpleSelect,
    table::{self, DatabaseColumn},
};
use hashql_core::symbol::sym;

use super::object;
use crate::postgres::DatabaseContext;

enum TypeIdColumn {
    BaseUrl,
    Version,
}

impl DatabaseColumn<'_> for TypeIdColumn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::BaseUrl => "base_url".into(),
            Self::Version => "version".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::BaseUrl | Self::Version => PostgresType::Text,
        }
    }
}

const TYPE_ID: Correlation<TypeIdColumn> = Correlation::new("type_id");

/// Aggregates an entity edition's direct type IDs from the joined `entity_edition_cache` row.
///
/// ```sql
/// COALESCE(
///     (SELECT jsonb_agg(jsonb_build_object(
///          $base_url, "type_id"."base_url",
///          $version, "type_id"."version"
///      ))
///      FROM UNNEST(
///          ("eec"."base_urls")[1:"eec"."direct_types"],
///          (("eec"."versions")[1:"eec"."direct_types"])::text[]
///      ) AS "type_id"("base_url", "version")),
///     jsonb_build_array()
/// )
/// ```
///
/// The cache arrays store every ancestor depth with the edition's direct types in the
/// `1..=direct_types` prefix. Slicing `[1:direct_types]` before `UNNEST` skips inherited
/// supertypes and casts only the direct-type version prefix to `text[]`. An edition without direct
/// types yields zero `UNNEST` rows, where `jsonb_agg` returns `NULL`, and the `COALESCE` fallback
/// maps both empty prefixes and `LEFT OUTER JOIN` misses to `[]`.
pub(super) fn eval_entity_type_ids<A: Allocator>(db: &mut DatabaseContext<'_, A>) -> Expression {
    let cache = db.projections.entity_edition_cache();

    let direct_types = cache.column(&table::EntityEditionCache::DirectTypes);

    let base_urls_slice = cache
        .column(&table::EntityEditionCache::BaseUrls)
        .array_slice(Constant::U32(1), direct_types.clone());

    let versions_slice = cache
        .column(&table::EntityEditionCache::Versions)
        .array_slice(Constant::U32(1), direct_types)
        .cast(PostgresType::Array(Box::new(PostgresType::Text)));

    let entry = object(
        db,
        [
            (sym::base_url, TYPE_ID.column(&TypeIdColumn::BaseUrl)),
            (sym::version, TYPE_ID.column(&TypeIdColumn::Version)),
        ],
    );

    let select = SimpleSelect::builder()
        .selects(vec![SelectExpression::new(Function::JsonAgg(Box::new(
            entry,
        )))])
        .from(FromItem::Function {
            lateral: false,
            function: Function::Unnest(vec![base_urls_slice, versions_slice]),
            with_ordinality: false,
            alias: Some(TYPE_ID.into()),
            column_aliases: vec![TypeIdColumn::BaseUrl.name(), TypeIdColumn::Version.name()],
        })
        .build();

    Expression::select(select.into())
        .grouped()
        .coalesce(Expression::json_build_array([]))
}
