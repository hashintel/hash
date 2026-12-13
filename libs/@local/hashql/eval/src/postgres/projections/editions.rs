use hash_graph_postgres_store::store::postgres::query::{Alias, table};
use hashql_core::id::bit_vec::{BitRelations as _, FiniteBitSet};

const _: () = assert!(table::EntityEditions::ALL.len() <= u8::BITS as usize);

#[derive(Debug, Copy, Clone, hashql_core::id::Id)]
#[id(const)]
pub(crate) enum EntityEditionColumn {
    EditionId,
    Properties,
    Archived,
    Confidence,
    Provenance,
    PropertyMetadata,
    CreatedById,
}

const impl From<table::EntityEditions> for EntityEditionColumn {
    fn from(value: table::EntityEditions) -> Self {
        match value {
            table::EntityEditions::EditionId => EntityEditionColumn::EditionId,
            table::EntityEditions::Properties => EntityEditionColumn::Properties,
            table::EntityEditions::Archived => EntityEditionColumn::Archived,
            table::EntityEditions::Confidence => EntityEditionColumn::Confidence,
            table::EntityEditions::Provenance => EntityEditionColumn::Provenance,
            table::EntityEditions::PropertyMetadata => EntityEditionColumn::PropertyMetadata,
            table::EntityEditions::CreatedById => EntityEditionColumn::CreatedById,
        }
    }
}

/// Bitset of [`table::EntityEditions`] columns requested by a query.
#[derive(Debug, Copy, Clone, PartialEq)]
#[repr(transparent)]
pub(crate) struct EntityEditionColumns(FiniteBitSet<EntityEditionColumn, u8>);

impl EntityEditionColumns {
    #[cfg(test)]
    pub(crate) const ALL: Self = Self(FiniteBitSet::from_slice(&EntityEditionColumn::all()));
    #[cfg(test)]
    pub(crate) const EMPTY: Self = Self(FiniteBitSet::from_slice(&[]));
    /// Columns carrying per-property entries that [`AuthorizationPatch`] masks.
    ///
    /// [`AuthorizationPatch`]: crate::postgres::AuthorizationPatch
    pub(crate) const MASKED: Self = Self(FiniteBitSet::from_slice(&[
        EntityEditionColumn::Properties,
        EntityEditionColumn::PropertyMetadata,
    ]));

    #[must_use]
    pub(crate) const fn single(column: table::EntityEditions) -> Self {
        Self(FiniteBitSet::from_slice(&[column.into()]))
    }

    pub(crate) const fn insert_all(&mut self, columns: Self) {
        self.0.union(&columns.0);
    }

    #[must_use]
    pub(crate) const fn is_empty(self) -> bool {
        self.0.is_empty()
    }

    #[must_use]
    pub(crate) const fn contains(self, column: table::EntityEditions) -> bool {
        self.0.contains(column.into())
    }

    #[must_use]
    pub(crate) const fn needs_property_masking(self) -> bool {
        let mut this = self.0;
        this.intersect(&Self::MASKED.0);

        !this.is_empty()
    }

    #[cfg(debug_assertions)]
    #[expect(
        clippy::cast_possible_truncation,
        reason = "the length is always bounded to be under u32"
    )]
    #[must_use]
    pub(crate) const fn masked_column_count(self) -> u32 {
        let mut this = self.0;
        this.intersect(&Self::MASKED.0);

        this.len() as u32
    }

    pub(crate) fn iter(self) -> impl Iterator<Item = table::EntityEditions> {
        table::EntityEditions::ALL
            .into_iter()
            .filter(move |&column| self.contains(column))
    }
}

/// Alias and requested column subset for an `entity_editions` `LATERAL` subquery.
#[derive(Debug, Copy, Clone)]
pub(crate) struct EntityEditionsProjection {
    alias: Alias,
    columns: EntityEditionColumns,
}

impl EntityEditionsProjection {
    #[must_use]
    pub(crate) const fn new(alias: Alias, columns: EntityEditionColumns) -> Self {
        Self { alias, columns }
    }

    #[must_use]
    pub(crate) const fn alias(self) -> Alias {
        self.alias
    }

    #[must_use]
    pub(crate) const fn columns(self) -> EntityEditionColumns {
        self.columns
    }

    pub(crate) const fn insert_all(&mut self, columns: EntityEditionColumns) {
        self.columns.insert_all(columns);
    }
}
