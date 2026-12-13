//! Lazy join planner for entity-backed SQL queries.
//!
//! See [`Projections`] for the main planner type.

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    Alias, Aliased, AliasedCorrelation, Column, ColumnName, Constant, Correlation, Expression,
    ForeignKeyReference, FromItem, Function, JoinType, PostgresType, SelectExpression,
    SelectStatement, SimpleSelect, Table,
    table::{self, DatabaseColumn},
};
use hashql_core::symbol::sym;

use super::Parameters;

mod auxiliary;
#[cfg(test)]
mod tests;

pub(crate) use auxiliary::AuxiliaryProjections;

/// Output columns of the direct-type aggregation lateral.
enum EntityTypeIds {
    /// The entity's direct type IDs as a `jsonb` array.
    Value,
}

impl DatabaseColumn<'_> for EntityTypeIds {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::Value => "entity_type_ids".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::Value => PostgresType::JsonB,
        }
    }
}

/// The relation exposing the aggregated direct type IDs.
const ENTITY_TYPE_IDS: Correlation<EntityTypeIds> = Correlation::new("entity_edition_cache");

/// Output columns of the `UNNEST` over `entity_edition_cache` parallel type arrays.
enum UnnestTypeColumn {
    BaseUrl,
    Version,
    Ordinality,
}

impl DatabaseColumn<'_> for UnnestTypeColumn {
    fn name(&self) -> ColumnName<'static> {
        match self {
            Self::BaseUrl => "b".into(),
            Self::Version => "v".into(),
            Self::Ordinality => "ordinality".into(),
        }
    }

    fn postgres_type(&self) -> PostgresType {
        match self {
            Self::BaseUrl | Self::Version => PostgresType::Text,
            Self::Ordinality => PostgresType::Int8,
        }
    }
}

/// The `UNNEST` relation inside [`Projections::build_entity_type_ids`].
const UNNEST_TYPE: Correlation<UnnestTypeColumn> = Correlation::new("u");

/// Lazy join planner for entity-backed SQL queries.
///
/// Accessors such as [`Self::entity_editions`] register a required table join and return a handle
/// to it. [`Self::build_from`] assembles the `FROM` tree once at the end.
#[derive(Debug)]
pub(crate) struct Projections {
    index: usize,

    /// Base table alias, always present so every other join correlates against it.
    pub base_alias: Alias,

    pub entity_editions: Option<Alias>,
    pub entity_ids: Option<Alias>,
    pub entity_type_ids: Option<Alias>,
    pub left: Option<Alias>,
    pub right: Option<Alias>,
}

impl Projections {
    pub(crate) const fn new() -> Self {
        let mut index = 0;
        let base_alias = Self::next_alias(&mut index);

        Self {
            index,
            base_alias,
            entity_editions: None,
            entity_ids: None,
            entity_type_ids: None,
            left: None,
            right: None,
        }
    }

    pub(crate) const fn snapshot(&self) -> Self {
        Self { ..*self }
    }

    const fn next_alias(index: &mut usize) -> Alias {
        let alias = Alias {
            condition_index: 0,
            chain_depth: 0,
            number: *index,
        };

        *index += 1;

        alias
    }

    pub(crate) fn entity_editions(&mut self) -> AliasedCorrelation<table::EntityEditions> {
        let alias = *self
            .entity_editions
            .get_or_insert_with(|| Self::next_alias(&mut self.index));

        Correlation::of(Table::EntityEditions).at(alias)
    }

    /// Base `entity_temporal_metadata` relation, present in every query.
    pub(crate) const fn temporal_metadata(
        &self,
    ) -> AliasedCorrelation<table::EntityTemporalMetadata> {
        Correlation::of(Table::EntityTemporalMetadata).at(self.base_alias)
    }

    pub(crate) fn entity_ids(&mut self) -> AliasedCorrelation<table::EntityIds> {
        let alias = *self
            .entity_ids
            .get_or_insert_with(|| Self::next_alias(&mut self.index));

        Correlation::of(Table::EntityIds).at(alias)
    }

    /// Registers the direct-type aggregation lateral and returns its `jsonb` column expression.
    pub(crate) fn entity_type_ids(&mut self) -> Expression {
        let alias = *self
            .entity_type_ids
            .get_or_insert_with(|| Self::next_alias(&mut self.index));

        ENTITY_TYPE_IDS
            .at(alias)
            .nullable()
            .column(&EntityTypeIds::Value)
    }

    pub(crate) fn left_entity(&mut self) -> AliasedCorrelation<table::EntityHasLeftEntity> {
        let alias = *self
            .left
            .get_or_insert_with(|| Self::next_alias(&mut self.index));

        Correlation::of(Table::EntityHasLeftEntity)
            .at(alias)
            .nullable()
    }

    pub(crate) fn right_entity(&mut self) -> AliasedCorrelation<table::EntityHasRightEntity> {
        let alias = *self
            .right
            .get_or_insert_with(|| Self::next_alias(&mut self.index));

        Correlation::of(Table::EntityHasRightEntity)
            .at(alias)
            .nullable()
    }

    /// Builds the `FROM` clause with all joins requested during compilation.
    ///
    /// `entity_temporal_metadata` is always the base table. Other tables join conditionally when
    /// the filter body or required outputs access their paths, and `CROSS JOIN LATERAL`
    /// continuation subqueries append last.
    pub(crate) fn build_from(
        &self,
        parameters: &mut Parameters<'_, impl Allocator>,
        laterals: Vec<FromItem<'static>, impl Allocator>,
    ) -> FromItem<'static> {
        let base = FromItem::table(Table::EntityTemporalMetadata)
            .alias(Table::EntityTemporalMetadata.aliased_name(self.base_alias))
            .build();

        let mut from = base;

        // entity_ids ON (web_id, entity_uuid) (INNER)
        if let Some(alias) = self.entity_ids {
            from = self.build_entity_ids(from, alias);
        }

        // entity_type_ids: self-contained LATERAL over entity_edition_cache that unnests the
        // parallel arrays into a JSONB array. The cache arrays place direct types before inherited
        // ones. The ordinality predicate keeps only direct types.
        //
        // LEFT JOIN LATERAL (
        //     SELECT jsonb_agg(jsonb_build_object($base_url, u."b", $version, u."v"))
        //            AS "entity_type_ids"
        //     FROM "entity_edition_cache" AS "eec"
        //       CROSS JOIN LATERAL UNNEST("eec"."base_urls", "eec"."versions"::text[])
        //            WITH ORDINALITY AS "u"("b", "v", "ordinality")
        //     WHERE "eec"."entity_edition_id" = "base"."entity_edition_id"
        //       AND "u"."ordinality" <= "eec"."direct_types"
        // ) AS <alias> ON TRUE
        if let Some(alias) = self.entity_type_ids {
            from = self.build_entity_type_ids(parameters, from, alias);
        }

        // entity_has_left_entity ON (web_id, entity_uuid) (LEFT OUTER)
        if let Some(alias) = self.left {
            from = self.build_entity_has_left_entity(from, alias);
        }

        // entity_has_right_entity ON (web_id, entity_uuid) (LEFT OUTER)
        if let Some(alias) = self.right {
            from = self.build_entity_has_right_entity(from, alias);
        }

        // CROSS JOIN LATERAL entity_editions ON edition_id (INNER)
        if let Some(alias) = self.entity_editions {
            from = self.build_entity_editions(from, alias);
        }

        // CROSS JOIN LATERALs for continuation subqueries (must come after
        // all regular joins since they may reference any of the joined tables)
        for lateral in laterals {
            from = from.cross_join(lateral);
        }

        from
    }

    /// Builds `entity_editions` as a `LATERAL` subquery with explicit column projections.
    ///
    /// ```sql
    /// CROSS JOIN LATERAL (
    ///     SELECT ee.<col> AS <col>, ...
    ///     FROM entity_editions AS ee
    ///     WHERE ee.edition_id = base.edition_id
    /// ) AS <alias>
    /// ```
    ///
    /// Explicit column projections let [`AuthorizationPatch`] locate and rewrite individual column
    /// expressions (such as masking protected keys in `properties`).
    ///
    /// [`AuthorizationPatch`]: super::AuthorizationPatch
    pub(crate) fn build_entity_editions(
        &self,
        from: FromItem<'static>,
        alias: Alias,
    ) -> FromItem<'static> {
        const INNER: Aliased<table::EntityEditions> = Aliased::of(Table::EntityEditions, "ee");

        // ee.edition_id = base.edition_id
        let correlation = Expression::equal(
            INNER.column(&table::EntityEditions::EditionId),
            self.temporal_metadata()
                .column(&table::EntityTemporalMetadata::EditionId),
        );

        // project every column as `ee.<column> AS <column>` so each column is addressable by name
        let selects = table::EntityEditions::ALL
            .into_iter()
            .map(|column| SelectExpression::Expression {
                expression: INNER.column(&column),
                output_name: Some(column.name().into_identifier()),
            })
            .collect();

        // SELECT
        //  ee.[property] AS [property],
        //  ...
        // FROM entity_editions as ee
        // WHERE ee.edition_id = base.edition_id
        let select = SimpleSelect::builder()
            .selects(selects)
            .from(FromItem::from(INNER))
            .where_clause(correlation)
            .build();

        let subquery = SelectStatement::builder().select_clause(select).build();

        // LATERAL (subquery) AS [alias]
        let lateral = FromItem::Subquery {
            lateral: true,
            statement: Box::new(subquery),
            alias: Some(Table::EntityEditions.aliased_name(alias)),
            column_aliases: vec![],
        };

        // CROSS JOIN LATERAL (...)
        from.cross_join(lateral)
    }

    pub(crate) fn build_entity_ids<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
    ) -> FromItem<'item> {
        let fk = ForeignKeyReference::Double {
            on: [
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::WebId),
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EntityUuid),
            ],
            join: [
                Column::EntityIds(table::EntityIds::WebId),
                Column::EntityIds(table::EntityIds::EntityUuid),
            ],
            join_type: JoinType::Inner,
        };

        from.join(
            JoinType::Inner,
            FromItem::table(Table::EntityIds).alias(Table::EntityIds.aliased_name(alias)),
        )
        .on(fk.conditions(self.base_alias, alias))
        .build()
    }

    fn build_entity_type_ids(
        &self,
        parameters: &mut Parameters<'_, impl Allocator>,
        from: FromItem<'static>,
        alias: Alias,
    ) -> FromItem<'static> {
        const CACHE: Aliased<table::EntityEditionCache> =
            Aliased::of(Table::EntityEditionCache, "eec");

        let inner_from = FromItem::from(CACHE).cross_join(FromItem::Function {
            lateral: true,
            function: Function::Unnest(vec![
                CACHE.column(&table::EntityEditionCache::BaseUrls),
                CACHE
                    .column(&table::EntityEditionCache::Versions)
                    .cast(PostgresType::Array(Box::new(PostgresType::Text))),
            ]),
            with_ordinality: true,
            alias: Some(UNNEST_TYPE.into()),
            column_aliases: vec![
                UnnestTypeColumn::BaseUrl.name(),
                UnnestTypeColumn::Version.name(),
                UnnestTypeColumn::Ordinality.name(),
            ],
        });

        // WHERE "eec"."entity_edition_id" = "base"."entity_edition_id"
        let correlation = Expression::equal(
            CACHE.column(&table::EntityEditionCache::EntityEditionId),
            self.temporal_metadata()
                .column(&table::EntityTemporalMetadata::EditionId),
        );
        // AND "u"."ordinality" <= "eec"."direct_types": the cache arrays cover all inheritance
        // depths with the direct types as prefix, whereas `entity_type_ids` only exposes direct
        // types.
        let direct_prefix = Expression::less_or_equal(
            UNNEST_TYPE.column(&UnnestTypeColumn::Ordinality),
            CACHE.column(&table::EntityEditionCache::DirectTypes),
        );

        let subquery = SimpleSelect::builder()
            .selects(vec![SelectExpression::Expression {
                expression: Expression::from(Function::JsonAgg(Box::new(
                    Expression::json_build_object([
                        (
                            parameters.symbol(sym::base_url).to_expr(),
                            UNNEST_TYPE.column(&UnnestTypeColumn::BaseUrl),
                        ),
                        (
                            parameters.symbol(sym::version).to_expr(),
                            UNNEST_TYPE.column(&UnnestTypeColumn::Version),
                        ),
                    ]),
                ))),
                output_name: Some(EntityTypeIds::Value.name().into_identifier()),
            }])
            .from(inner_from)
            .where_clause(Expression::all(vec![correlation, direct_prefix]))
            .build();

        let lateral = FromItem::Subquery {
            lateral: true,
            statement: Box::new(subquery.into()),
            alias: Some(ENTITY_TYPE_IDS.at(alias).into()),
            column_aliases: vec![],
        };

        from.join(JoinType::LeftOuter, lateral)
            .on(vec![Expression::from(Constant::Boolean(true))])
            .build()
    }

    fn build_entity_has_right_entity<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
    ) -> FromItem<'item> {
        let fk = ForeignKeyReference::Double {
            on: [
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::WebId),
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EntityUuid),
            ],
            join: [
                Column::EntityHasRightEntity(table::EntityHasRightEntity::WebId),
                Column::EntityHasRightEntity(table::EntityHasRightEntity::EntityUuid),
            ],
            join_type: JoinType::LeftOuter,
        };

        from.join(
            JoinType::LeftOuter,
            FromItem::table(Table::EntityHasRightEntity)
                .alias(Table::EntityHasRightEntity.aliased_name(alias)),
        )
        .on(fk.conditions(self.base_alias, alias))
        .build()
    }

    fn build_entity_has_left_entity<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
    ) -> FromItem<'item> {
        let fk = ForeignKeyReference::Double {
            on: [
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::WebId),
                Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EntityUuid),
            ],
            join: [
                Column::EntityHasLeftEntity(table::EntityHasLeftEntity::WebId),
                Column::EntityHasLeftEntity(table::EntityHasLeftEntity::EntityUuid),
            ],
            join_type: JoinType::LeftOuter,
        };

        from.join(
            JoinType::LeftOuter,
            FromItem::table(Table::EntityHasLeftEntity)
                .alias(Table::EntityHasLeftEntity.aliased_name(alias)),
        )
        .on(fk.conditions(self.base_alias, alias))
        .build()
    }
}
