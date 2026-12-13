use hash_graph_postgres_store::store::postgres::query::{Alias, table};

const _: () = assert!(table::EntityEditions::ALL.len() <= u8::BITS as usize);

/// Bitset of [`table::EntityEditions`] columns requested by a query.
#[derive(Debug, Copy, Clone, PartialEq)]
pub(crate) struct EntityEditionColumns(u8);

impl EntityEditionColumns {
    pub(crate) const ALL: Self = Self(
        Self::bit(table::EntityEditions::EditionId)
            | Self::bit(table::EntityEditions::Properties)
            | Self::bit(table::EntityEditions::Archived)
            | Self::bit(table::EntityEditions::Confidence)
            | Self::bit(table::EntityEditions::Provenance)
            | Self::bit(table::EntityEditions::PropertyMetadata)
            | Self::bit(table::EntityEditions::CreatedById),
    );
    pub(crate) const EMPTY: Self = Self(0);
    /// Columns carrying per-property entries that [`AuthorizationPatch`] masks.
    ///
    /// [`AuthorizationPatch`]: crate::postgres::AuthorizationPatch
    pub(crate) const MASKED: Self = Self(
        Self::bit(table::EntityEditions::Properties)
            | Self::bit(table::EntityEditions::PropertyMetadata),
    );

    #[must_use]
    pub(crate) const fn single(column: table::EntityEditions) -> Self {
        Self(Self::bit(column))
    }

    const fn bit(column: table::EntityEditions) -> u8 {
        match column {
            table::EntityEditions::EditionId => 1 << 0,
            table::EntityEditions::Properties => 1 << 1,
            table::EntityEditions::Archived => 1 << 2,
            table::EntityEditions::Confidence => 1 << 3,
            table::EntityEditions::Provenance => 1 << 4,
            table::EntityEditions::PropertyMetadata => 1 << 5,
            table::EntityEditions::CreatedById => 1 << 6,
        }
    }

    pub(crate) const fn insert_all(&mut self, columns: Self) {
        self.0 |= columns.0;
    }

    #[must_use]
    pub(crate) const fn is_empty(self) -> bool {
        self.0 == Self::EMPTY.0
    }

    #[must_use]
    pub(crate) const fn contains(self, column: table::EntityEditions) -> bool {
        (self.0 & Self::bit(column)) != 0
    }

    #[must_use]
    pub(crate) const fn needs_property_masking(self) -> bool {
        (self.0 & Self::MASKED.0) != 0
    }

    #[cfg(debug_assertions)]
    #[must_use]
    pub(crate) const fn masked_column_count(self) -> u32 {
        (self.0 & Self::MASKED.0).count_ones()
    }

    pub(crate) fn iter(self) -> impl Iterator<Item = table::EntityEditions> {
        table::EntityEditions::ALL
            .into_iter()
            .filter(move |&column| self.contains(column))
    }
}

const _: () = {
    let mut index = 0;
    while index < table::EntityEditions::ALL.len() {
        let column = table::EntityEditions::ALL[index];
        assert!(EntityEditionColumns::ALL.contains(column));
        index += 1;
    }
};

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
