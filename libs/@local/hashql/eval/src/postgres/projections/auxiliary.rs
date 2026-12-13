use core::mem;

use hash_graph_postgres_store::store::postgres::query::{
    Alias, AliasedCorrelation, Correlation, FromItem, JoinType, Table, TableName, TableReference,
    table,
};

use super::{EntityEditionsProjection, Projections};

/// Tracks joins that authorization conditions need.
///
/// Accessors reuse joins from the base [`Projections`] when available and fall back to fresh joins
/// compiled by [`Self::build_joins`].
#[derive(Debug)]
pub struct AuxiliaryProjections {
    index: usize,
    base: Projections,

    pub entity_ids: Option<Alias>,
    pub entity_edition_cache: Option<Alias>,
}

impl AuxiliaryProjections {
    pub(crate) const fn new(base: &Projections) -> Self {
        Self {
            index: base.index,
            base: base.snapshot(),
            entity_ids: None,
            entity_edition_cache: None,
        }
    }

    const fn next_alias(&mut self) -> Alias {
        let alias = Alias {
            condition_index: 0,
            chain_depth: 0,
            number: self.index,
        };
        self.index += 1;
        alias
    }

    pub(crate) const fn snapshot(&self) -> Self {
        Self {
            base: self.base.snapshot(),
            ..*self
        }
    }

    pub(crate) const fn temporal_metadata(
        &self,
    ) -> AliasedCorrelation<table::EntityTemporalMetadata> {
        self.base.temporal_metadata()
    }

    /// Requests entity-wide metadata joined on `(web_id, entity_uuid)`.
    pub(crate) const fn entity_ids(&mut self) -> AliasedCorrelation<table::EntityIds> {
        let alias = if let Some(base_alias) = self.base.entity_ids {
            base_alias
        } else if let Some(alias) = self.entity_ids {
            alias
        } else {
            let alias = self.next_alias();
            self.entity_ids = Some(alias);
            alias
        };

        Correlation::of(Table::EntityIds).at(alias)
    }

    pub(crate) const fn entity_editions(&self) -> Option<EntityEditionsProjection> {
        self.base.entity_editions
    }

    /// Requests cached type assignments for an entity edition.
    ///
    /// Reuses the base query's top-level `LEFT OUTER JOIN` (with [`AliasedCorrelation::nullable`])
    /// when present, and registers a fresh `INNER JOIN` assembled by [`Self::build_joins`]
    /// otherwise.
    pub(crate) const fn entity_edition_cache(
        &mut self,
    ) -> AliasedCorrelation<table::EntityEditionCache> {
        if let Some(base_alias) = self.base.entity_edition_cache {
            Correlation::of(Table::EntityEditionCache)
                .at(base_alias)
                .nullable()
        } else {
            let alias = if let Some(alias) = self.entity_edition_cache {
                alias
            } else {
                let alias = self.next_alias();
                self.entity_edition_cache = Some(alias);
                alias
            };

            Correlation::of(Table::EntityEditionCache).at(alias)
        }
    }

    /// Appends authorization joins before the `LATERAL` subqueries.
    ///
    /// The compiled `FROM` tree ends with a chain of `CROSS JOIN LATERAL` nodes (`entity_editions`,
    /// then continuations). Authorization joins appear before these subqueries to keep their
    /// aliases in scope for `LATERAL` expressions.
    pub(crate) fn build_joins(&self, mut from: FromItem<'static>) -> FromItem<'static> {
        // a constant placeholder lets us move the insertion subtree into the join builders without
        // cloning it. The joined subtree replaces it before return.
        const SENTINEL: FromItem<'static> = FromItem::Table {
            only: true,
            table: TableReference {
                schema: None,
                name: TableName::from_table(table::Table::OntologyIds),
            },
            alias: None,
            column_aliases: Vec::new(),
            tablesample: None,
        };

        if self.entity_ids.is_none() && self.entity_edition_cache.is_none() {
            return from;
        }

        // descend through the left children of CrossJoin nodes to the regular join tree underneath
        // the LATERAL chain.
        let mut inner = &mut from;
        while let FromItem::CrossJoin { left, right: _ } = inner {
            inner = left;
        }

        // temporarily swap the core out to append joins without cloning.
        let mut core = mem::replace(inner, SENTINEL);

        if let Some(alias) = self.entity_ids {
            core = self.base.build_entity_ids(core, alias);
        }

        if let Some(alias) = self.entity_edition_cache {
            // the inner join loses no edition: the store's write paths insert the cache row in the
            // transaction that creates the edition, and every edition names at least one type.
            core = self
                .base
                .build_entity_edition_cache(core, alias, JoinType::Inner);
        }

        *inner = core;

        from
    }
}
