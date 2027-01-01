use hash_graph_postgres_store::store::postgres::query::{Alias, table};
use hashql_core::id::bit_vec::{BitRelations as _, FiniteBitSet};

const _: () = assert!(table::EntityEditions::ALL.len() <= u8::BITS as usize);

#[derive(Debug, Copy, Clone, hashql_core::id::Id)]
#[id(const)]
enum EntityEditionColumn {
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
            table::EntityEditions::EditionId => Self::EditionId,
            table::EntityEditions::Properties => Self::Properties,
            table::EntityEditions::Archived => Self::Archived,
            table::EntityEditions::Confidence => Self::Confidence,
            table::EntityEditions::Provenance => Self::Provenance,
            table::EntityEditions::PropertyMetadata => Self::PropertyMetadata,
            table::EntityEditions::CreatedById => Self::CreatedById,
        }
    }
}

const impl From<EntityEditionColumn> for table::EntityEditions {
    fn from(value: EntityEditionColumn) -> Self {
        match value {
            EntityEditionColumn::EditionId => Self::EditionId,
            EntityEditionColumn::Properties => Self::Properties,
            EntityEditionColumn::Archived => Self::Archived,
            EntityEditionColumn::Confidence => Self::Confidence,
            EntityEditionColumn::Provenance => Self::Provenance,
            EntityEditionColumn::PropertyMetadata => Self::PropertyMetadata,
            EntityEditionColumn::CreatedById => Self::CreatedById,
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
    #[must_use]
    pub(crate) const fn masked_column_count(self) -> usize {
        let mut this = self.0;
        this.intersect(&Self::MASKED.0);

        this.len()
    }

    pub(crate) fn iter(self) -> impl Iterator<Item = table::EntityEditions> {
        self.0.iter().map(From::from)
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
