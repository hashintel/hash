//! Lazy join planner for entity-backed SQL queries.
//!
//! See [`Projections`] for the main planner type.

use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    Alias, Aliased, AliasedCorrelation, Column, Constant, Correlation, Expression,
    ForeignKeyReference, FromItem, JoinType, SelectExpression, SelectStatement, SimpleSelect,
    Table,
    table::{self, DatabaseColumn as _},
};

mod auxiliary;
mod editions;
#[cfg(test)]
mod tests;

pub(crate) use self::{
    auxiliary::AuxiliaryProjections,
    editions::{EntityEditionColumns, EntityEditionsProjection},
};

/// Lazy join planner for entity-backed SQL queries.
///
/// Accessors such as [`Self::entity_ids`] record table demands and return a reference to the joined
/// relation. [`Self::entity_edition_column`] records a single column and returns its
/// [`Expression`]. [`Self::build_from`] assembles the `FROM` tree once at the end.
#[derive(Debug)]
pub(crate) struct Projections {
    index: usize,

    /// Base table alias, always present as the root of every correlation.
    pub base_alias: Alias,

    pub entity_editions: Option<EntityEditionsProjection>,
    pub entity_ids: Option<Alias>,
    pub entity_edition_cache: Option<Alias>,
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
            entity_edition_cache: None,
            left: None,
            right: None,
        }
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

    pub(crate) const fn snapshot(&self) -> Self {
        Self { ..*self }
    }

    pub(crate) const fn entity_edition_columns(
        &mut self,
        columns: EntityEditionColumns,
    ) -> AliasedCorrelation<table::EntityEditions> {
        let alias = if let Some(projection) = &mut self.entity_editions {
            projection.insert_all(columns);
            projection.alias()
        } else {
            let alias = Self::next_alias(&mut self.index);
            self.entity_editions = Some(EntityEditionsProjection::new(alias, columns));
            alias
        };

        Correlation::of(Table::EntityEditions).at(alias)
    }

    pub(crate) fn entity_edition_column(&mut self, column: table::EntityEditions) -> Expression {
        self.entity_edition_columns(EntityEditionColumns::single(column))
            .column(&column)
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

    /// Registers a top-level `LEFT OUTER JOIN` to `entity_edition_cache` on `entity_edition_id`.
    ///
    /// Placing `entity_edition_cache` in the top-level join tree lets [`AuxiliaryProjections`]
    /// reuse the same join for policy and property-protection predicates.
    pub(crate) fn entity_edition_cache(&mut self) -> AliasedCorrelation<table::EntityEditionCache> {
        let alias = *self
            .entity_edition_cache
            .get_or_insert_with(|| Self::next_alias(&mut self.index));

        Correlation::of(Table::EntityEditionCache)
            .at(alias)
            .nullable()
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

    /// Builds `entity_editions` as a `LATERAL` subquery projecting only the requested columns.
    ///
    /// ```sql
    /// CROSS JOIN LATERAL (
    ///     SELECT ee.<col> AS <col>, ...
    ///     FROM entity_editions AS ee
    ///     WHERE ee.edition_id = base.edition_id
    /// ) AS <alias>
    /// ```
    ///
    /// When the caller requests no columns, the subquery projects `SELECT 1`. Explicit column
    /// aliases let [`AuthorizationPatch`] mask `properties` and `property_metadata` in place while
    /// keeping unrequested columns absent from the subquery output.
    ///
    /// [`AuthorizationPatch`]: super::AuthorizationPatch
    pub(crate) fn build_entity_editions(
        &self,
        from: FromItem<'static>,
        editions: EntityEditionsProjection,
    ) -> FromItem<'static> {
        const INNER: Aliased<table::EntityEditions> = Aliased::of(Table::EntityEditions, "ee");

        let alias = editions.alias();
        let columns = editions.columns();

        let correlation = Expression::equal(
            INNER.column(&table::EntityEditions::EditionId),
            self.temporal_metadata()
                .column(&table::EntityTemporalMetadata::EditionId),
        );

        let selects = if columns.is_empty() {
            vec![SelectExpression::new(Constant::U32(1))]
        } else {
            columns
                .iter()
                .map(|column| SelectExpression::Expression {
                    expression: INNER.column(&column),
                    output_name: Some(column.name().into_identifier()),
                })
                .collect()
        };

        let select = SimpleSelect::builder()
            .selects(selects)
            .from(FromItem::from(INNER))
            .where_clause(correlation)
            .build();

        let subquery = SelectStatement::builder().select_clause(select).build();

        let lateral = FromItem::Subquery {
            lateral: true,
            statement: Box::new(subquery),
            alias: Some(Table::EntityEditions.aliased_name(alias)),
            column_aliases: vec![],
        };

        from.cross_join(lateral)
    }

    pub(crate) fn build_entity_ids<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
    ) -> FromItem<'item> {
        let foreign_key = ForeignKeyReference::Double {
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
        .on(foreign_key.conditions(self.base_alias, alias))
        .build()
    }

    pub(crate) fn build_entity_edition_cache<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
        join_type: JoinType,
    ) -> FromItem<'item> {
        let foreign_key = ForeignKeyReference::Single {
            on: Column::EntityTemporalMetadata(table::EntityTemporalMetadata::EditionId),
            join: Column::EntityEditionCache(table::EntityEditionCache::EntityEditionId),
            join_type,
        };

        from.join(
            join_type,
            FromItem::table(Table::EntityEditionCache)
                .alias(Table::EntityEditionCache.aliased_name(alias)),
        )
        .on(foreign_key.conditions(self.base_alias, alias))
        .build()
    }

    fn build_entity_has_right_entity<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
    ) -> FromItem<'item> {
        let foreign_key = ForeignKeyReference::Double {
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
        .on(foreign_key.conditions(self.base_alias, alias))
        .build()
    }

    fn build_entity_has_left_entity<'item>(
        &self,
        from: FromItem<'item>,
        alias: Alias,
    ) -> FromItem<'item> {
        let foreign_key = ForeignKeyReference::Double {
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
        .on(foreign_key.conditions(self.base_alias, alias))
        .build()
    }

    /// Builds the `FROM` clause with all joins requested during compilation.
    ///
    /// `entity_temporal_metadata` is always the base table. Regular joins attach first, followed by
    /// `CROSS JOIN LATERAL` subqueries for `entity_editions` and island continuations.
    pub(crate) fn build_from(
        &self,
        laterals: Vec<FromItem<'static>, impl Allocator>,
    ) -> FromItem<'static> {
        let base = FromItem::table(Table::EntityTemporalMetadata)
            .alias(Table::EntityTemporalMetadata.aliased_name(self.base_alias))
            .build();

        let mut from = base;

        // `entity_ids` ON (`web_id`, `entity_uuid`) (`INNER JOIN`)
        if let Some(alias) = self.entity_ids {
            from = self.build_entity_ids(from, alias);
        }

        // `entity_edition_cache` ON `entity_edition_id` (`LEFT OUTER JOIN`)
        if let Some(alias) = self.entity_edition_cache {
            from = self.build_entity_edition_cache(from, alias, JoinType::LeftOuter);
        }

        // `entity_has_left_entity` ON (`web_id`, `entity_uuid`) (`LEFT OUTER JOIN`)
        if let Some(alias) = self.left {
            from = self.build_entity_has_left_entity(from, alias);
        }

        // `entity_has_right_entity` ON (`web_id`, `entity_uuid`) (`LEFT OUTER JOIN`)
        if let Some(alias) = self.right {
            from = self.build_entity_has_right_entity(from, alias);
        }

        // `CROSS JOIN LATERAL` `entity_editions` ON `edition_id`
        if let Some(editions) = self.entity_editions {
            from = self.build_entity_editions(from, editions);
        }

        // continuation `CROSS JOIN LATERAL` subqueries come after every base and edition join
        for lateral in laterals {
            from = from.cross_join(lateral);
        }

        from
    }
}
