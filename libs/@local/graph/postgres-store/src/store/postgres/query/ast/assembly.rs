//! Typed assembly for statements built as AST values.
//!
//! Statements are composed from shared AST fragments and rendered to SQL once when leaving through
//! [`BoundStatement`]. Each helper enforces one invariant in the type system:
//!
//! - [`Binder`] owns the parameter list. Every parameter placeholder is created by
//!   [`Binder::bind`], keeping indices and bound values synchronized by construction.
//! - [`SelectList`] owns a statement's output columns. Adding an output expression returns its
//!   zero-based column index, keeping row decoders aligned when select items move.
//! - [`Aliased`] pairs a base table with its statement-local alias (such as `meta` or `edition`)
//!   and its column vocabulary. Defining it as a module constant keeps every reference in sync,
//!   prevents qualifying foreign columns through the alias, and converts into the table's `FROM`
//!   item for [`inner_join_on`] and [`left_join_on`] chains.
//! - [`Correlation`] names a derived relation (an `UNNEST`, subquery, `LATERAL`, or CTE output)
//!   with its column vocabulary and no `FROM` item. Derived `FROM` items accept it as an alias and
//!   CTEs declare it through [`CommonTableExpression`], preventing accidental joins against a bare
//!   derived name as if it were a base table.
//!
//! [`inner_join_on`]: FromItem::inner_join_on
//! [`left_join_on`]: FromItem::left_join_on
//! [`CommonTableExpression`]: super::CommonTableExpression

use core::marker::PhantomData;

use tokio_postgres::types::ToSql;

use super::ParameterIndex;
use crate::store::postgres::query::{
    Expression, ExpressionNullability, FromItem, NullPadded, Nullability, PostgresType,
    SelectExpression, SelectStatement, TableName, TableReference, Transpile as _,
    table::{Alias, DatabaseColumn, Table},
};

/// Parameter list of one statement under construction.
///
/// Every parameter enters through [`Self::bind`], which appends the value and returns the typed
/// placeholder citing it. [`Self::into_parameters`] yields the bound values in placeholder order.
#[derive(Default)]
pub struct Binder<'params> {
    parameters: Vec<&'params (dyn ToSql + Sync)>,
}

impl<'params> Binder<'params> {
    /// Binds `value` as the next parameter and returns the placeholder declared as `type`.
    pub fn bind(&mut self, value: &'params (dyn ToSql + Sync), r#type: PostgresType) -> Expression {
        self.parameters.push(value);

        let index = ParameterIndex::new(self.parameters.len())
            .unwrap_or_else(|| unreachable!("after a push the length is always non-zero"));

        Expression::parameter(index, r#type, ExpressionNullability::Nullable)
    }

    /// Consumes the binder, yielding bound parameters in placeholder order.
    #[must_use]
    pub fn into_parameters(self) -> Vec<&'params (dyn ToSql + Sync)> {
        self.parameters
    }
}

/// Finished statement carrying rendered SQL, bound parameters, and output column indices.
///
/// Packing all three together keeps each statement paired with its own parameter list and row
/// decoder indices.
pub struct BoundStatement<'param, C> {
    /// The rendered statement text.
    pub sql: String,
    /// The bind list, in placeholder order.
    pub parameters: Vec<&'param (dyn ToSql + Sync)>,
    /// The output column indices the select list assigned.
    pub columns: C,
}

impl<'param, C> BoundStatement<'param, C> {
    /// Renders `statement` and packs it with the binder's parameters and the output columns.
    pub fn new(statement: &SelectStatement, binder: Binder<'param>, columns: C) -> Self {
        Self {
            sql: statement.transpile_to_string(),
            parameters: binder.into_parameters(),
            columns,
        }
    }
}

/// Output columns of one statement under construction.
///
/// Each [`Self::output`] call appends one select expression and returns its zero-based column index
/// for the decoder. [`Self::into_selects`] yields the select expressions in index order.
#[derive(Default)]
pub struct SelectList {
    selects: Vec<SelectExpression>,
}

impl SelectList {
    /// Appends one output expression and returns its zero-based column index.
    pub fn output(&mut self, expression: impl Into<Expression>) -> usize {
        let index = self.selects.len();
        self.selects.push(SelectExpression::new(expression));

        index
    }

    /// Consumes the list, yielding select expressions in index order.
    #[must_use]
    pub fn into_selects(self) -> Vec<SelectExpression> {
        self.selects
    }
}

/// Statement-local table reference bound to its column vocabulary.
///
/// Names one `FROM` item inside a statement (either a table under its own name or `<table> AS
/// <name>`) and is designed to live as a `const` beside the query. [`Self::column`] accepts only
/// `C`, catching mismatched table-column pairs at compile time.
///
/// Declare a relation on the null-padded side of an outer join with [`Self::nullable`].
/// [`FromItem::left_join_on`] enforces this in debug builds.
///
/// Constructors take concrete types instead of `impl Into` to remain `const fn`: [`Self::table`]
/// and [`Self::of`] accept [`Table`], while [`Self::renaming`] takes a CTE name string.
#[derive(Debug)]
pub struct Aliased<C> {
    /// Name the `FROM` item stands under (the alias, or the table's own name).
    name: &'static str,
    /// Base table being renamed in the `... AS <name>` form.
    base: Option<&'static str>,
    /// Whether an outer join can pad this relation's row with `NULL`.
    nullability: Nullability,
    columns: PhantomData<fn() -> C>,
}

impl<C> Aliased<C> {
    /// Stands a schema table under its own name.
    #[must_use]
    pub const fn table(table: Table) -> Self {
        Self {
            name: table.as_str(),
            base: None,
            nullability: Nullability::NonNull,
            columns: PhantomData,
        }
    }

    /// Aliases a schema table (`<table> AS <name>`).
    #[must_use]
    pub const fn of(table: Table, name: &'static str) -> Self {
        Self::renaming(table.as_str(), name)
    }

    /// Aliases a named table (`<base> AS <name>`), for renaming a CTE.
    #[must_use]
    pub const fn renaming(base: &'static str, name: &'static str) -> Self {
        Self {
            name,
            base: Some(base),
            nullability: Nullability::NonNull,
            columns: PhantomData,
        }
    }

    /// Declares this relation as null-padded by an outer join.
    ///
    /// Every [`Self::column`] of the result is [`ExpressionNullability::Nullable`].
    #[must_use]
    pub const fn nullable(self) -> Self {
        Self {
            nullability: Nullability::Nullable,
            ..self
        }
    }

    /// Table reference other clauses cite this relation by.
    #[must_use]
    pub fn reference(self) -> TableReference<'static> {
        TableReference {
            schema: None,
            name: TableName::from(self.name),
        }
    }
}

impl<C: DatabaseColumn<'static>> Aliased<C> {
    /// Qualifies `column` with this relation's name.
    ///
    /// Carries the column's schema type, nullability, and collation. A [`Self::nullable`] relation
    /// widens nullability to [`ExpressionNullability::Nullable`].
    #[must_use]
    pub fn column(self, column: &C) -> Expression {
        Expression::column(
            self.reference(),
            column.name(),
            &column.postgres_type(),
            ExpressionNullability::from(self.nullability).join(column.nullability().into()),
            column.collation(),
        )
    }
}

impl<C> Clone for Aliased<C> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<C> Copy for Aliased<C> {}

impl<C> From<Aliased<C>> for FromItem<'static> {
    fn from(relation: Aliased<C>) -> Self {
        relation.base.map_or_else(
            || Self::table(relation.reference()).build(),
            |base| {
                Self::table(TableReference {
                    schema: None,
                    name: TableName::from(base),
                })
                .alias(relation.name)
                .build()
            },
        )
    }
}

impl<C> From<Aliased<C>> for NullPadded<'static> {
    /// Wraps `relation` for the null-padded side of an outer join.
    ///
    /// # Panics
    ///
    /// Panics in debug builds if `relation` was not marked with [`Aliased::nullable`].
    fn from(relation: Aliased<C>) -> Self {
        debug_assert!(
            relation.nullability.is_nullable(),
            "relation `{}` should be declared `nullable()` to stand on the null-padded side of an \
             outer join",
            relation.name
        );

        Self::from(FromItem::from(relation))
    }
}

/// Derived relation's statement-local name bound to its column vocabulary.
///
/// Names relations that exist only inside the enclosing statement (`UNNEST`, subqueries, `LATERAL`
/// items, and CTEs) and intentionally provides no `FROM` item. Derived `FROM` items take it as
/// their alias and CTEs declare it through [`CommonTableExpression`], while base tables use
/// [`Aliased`].
///
/// [`CommonTableExpression`]: super::CommonTableExpression
pub struct Correlation<C> {
    /// The name the derived relation stands under.
    name: &'static str,
    /// Whether an outer join can pad this relation's row with `NULL`.
    nullability: Nullability,
    columns: PhantomData<fn() -> C>,
}

impl<C> Correlation<C> {
    /// Names a derived relation.
    #[must_use]
    pub const fn new(name: &'static str) -> Self {
        Self {
            name,
            nullability: Nullability::NonNull,
            columns: PhantomData,
        }
    }

    /// Names a derived relation from a [`Table`] enum variant.
    #[must_use]
    pub const fn of(table: Table) -> Self {
        Self::new(table.as_str())
    }

    /// Declares this relation as null-padded by an outer join.
    ///
    /// Every [`Self::column`] of the result is [`ExpressionNullability::Nullable`].
    #[must_use]
    pub const fn nullable(self) -> Self {
        Self {
            nullability: Nullability::Nullable,
            ..self
        }
    }

    /// Renames this relation (`<self> AS <name>`) while keeping its column vocabulary.
    ///
    /// The result converts into a `FROM` item so a CTE can join under a second name.
    #[must_use]
    pub const fn renames(self, name: &'static str) -> Aliased<C> {
        Aliased::renaming(self.name, name)
    }

    /// Table reference other clauses cite this relation by.
    #[must_use]
    pub fn reference(self) -> TableReference<'static> {
        TableReference {
            schema: None,
            name: TableName::from(self.name),
        }
    }

    /// Stands the relation under an allocator-issued alias: the `"name_c_d_n"` form.
    ///
    /// Derived relations of the same kind in one statement render distinct names when each
    /// takes its own alias.
    #[must_use]
    pub const fn at(self, alias: Alias) -> AliasedCorrelation<C> {
        AliasedCorrelation {
            name: self.name,
            alias,
            nullability: self.nullability,
            columns: PhantomData,
        }
    }
}

impl<C: DatabaseColumn<'static>> Correlation<C> {
    /// Qualifies `column` with this relation's name.
    ///
    /// Carries the column's declared type, nullability, and collation. A [`Self::nullable`]
    /// relation widens nullability to [`ExpressionNullability::Nullable`].
    #[must_use]
    pub fn column(self, column: &C) -> Expression {
        Expression::column(
            self.reference(),
            column.name(),
            &column.postgres_type(),
            ExpressionNullability::from(self.nullability).join(column.nullability().into()),
            column.collation(),
        )
    }
}

impl<C> Clone for Correlation<C> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<C> Copy for Correlation<C> {}

impl<C> From<Correlation<C>> for TableReference<'static> {
    fn from(relation: Correlation<C>) -> Self {
        relation.reference()
    }
}

impl<C> From<Correlation<C>> for TableName<'static> {
    fn from(relation: Correlation<C>) -> Self {
        Self::from(relation.name)
    }
}

/// Derived relation standing under an allocator-issued alias from [`Correlation::at`].
///
/// Preserves the correlation's column vocabulary while rendering `"name_c_d_n"` through
/// [`Self::reference`] and [`Self::column`].
pub struct AliasedCorrelation<C> {
    /// Base name of the derived relation before the alias suffix.
    name: &'static str,
    /// Allocator-issued alias carried by the rendered name.
    alias: Alias,
    /// Whether an outer join can pad this relation's row with `NULL`.
    nullability: Nullability,
    columns: PhantomData<fn() -> C>,
}

impl<C> AliasedCorrelation<C> {
    /// Declares this relation as null-padded by an outer join.
    ///
    /// Every [`Self::column`] of the result is [`ExpressionNullability::Nullable`].
    #[must_use]
    pub const fn nullable(self) -> Self {
        Self {
            nullability: Nullability::Nullable,
            ..self
        }
    }

    /// Table reference other clauses cite this relation by.
    #[must_use]
    pub fn reference(&self) -> TableReference<'static> {
        TableReference {
            schema: None,
            name: self.alias.qualify(self.name),
        }
    }
}

impl<C: DatabaseColumn<'static>> AliasedCorrelation<C> {
    /// Qualifies `column` with this relation's name.
    ///
    /// Carries the column's declared type, nullability, and collation. A [`Self::nullable`]
    /// relation widens nullability to [`ExpressionNullability::Nullable`].
    #[must_use]
    pub fn column(&self, column: &C) -> Expression {
        Expression::column(
            self.reference(),
            column.name(),
            &column.postgres_type(),
            ExpressionNullability::from(self.nullability).join(column.nullability().into()),
            column.collation(),
        )
    }
}

impl<C> Clone for AliasedCorrelation<C> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<C> Copy for AliasedCorrelation<C> {}

impl<C> From<AliasedCorrelation<C>> for TableReference<'static> {
    fn from(relation: AliasedCorrelation<C>) -> Self {
        relation.reference()
    }
}

impl<C> From<AliasedCorrelation<C>> for TableName<'static> {
    fn from(relation: AliasedCorrelation<C>) -> Self {
        relation.alias.qualify(relation.name)
    }
}

#[cfg(test)]
mod tests {
    use super::{Aliased, Binder, SelectList};
    use crate::store::postgres::query::{
        Expression, ExpressionNullability, ExpressionType, FromItem, PostgresType, Transpile as _,
        table::{EntityEmbeddings, EntityIds, EntityTemporalMetadata, Table},
    };

    /// Placeholders number from one in bind order, which is the order the parameter list holds.
    #[test]
    fn placeholders_number_in_bind_order() {
        let mut binder = Binder::default();

        let first = binder.bind(&1_i32, PostgresType::Int4);
        let second = binder.bind(&2_i32, PostgresType::Int4);

        assert_eq!(first.transpile_to_string(), "($1::int4)");
        assert_eq!(second.transpile_to_string(), "($2::int4)");
        assert_eq!(binder.into_parameters().len(), 2);
    }

    /// Output indices are zero-based select-list positions, and the list renders in that order.
    #[test]
    fn select_list_indices_match_render_order() {
        const META: Aliased<EntityTemporalMetadata> =
            Aliased::of(Table::EntityTemporalMetadata, "meta");

        let mut select = SelectList::default();

        let first = select.output(META.column(&EntityTemporalMetadata::WebId));
        let second = select.output(META.column(&EntityTemporalMetadata::EntityUuid));

        assert_eq!(first, 0);
        assert_eq!(second, 1);

        let selects = select.into_selects();
        assert_eq!(selects.len(), 2);
        assert_eq!(
            selects[0].transpile_to_string(),
            "\"meta\".\"web_id\"",
            "the first output renders at the first position"
        );
    }

    #[test]
    fn aliases_render_quoted_and_stay_typed() {
        const META: Aliased<EntityTemporalMetadata> =
            Aliased::of(Table::EntityTemporalMetadata, "meta");
        const EMBEDDING: Aliased<EntityEmbeddings> =
            Aliased::of(Table::EntityEmbeddings, "embedding");

        assert_eq!(META.reference().transpile_to_string(), "\"meta\"");
        assert_eq!(
            META.column(&EntityTemporalMetadata::TransactionTime)
                .transpile_to_string(),
            "\"meta\".\"transaction_time\""
        );

        // `META.column(&EntityEmbeddings::WebId)` is the compile error the type parameter buys.
        assert_eq!(
            EMBEDDING
                .column(&EntityEmbeddings::WebId)
                .transpile_to_string(),
            "\"embedding\".\"web_id\""
        );
    }

    #[test]
    fn column_info() {
        const IDS: Aliased<EntityIds> = Aliased::table(Table::EntityIds);

        let info = |column: Expression| (column.info.r#type, column.info.nullability);

        assert_eq!(
            info(IDS.column(&EntityIds::WebId)),
            (ExpressionType::Uuid, ExpressionNullability::NonNull)
        );
        assert_eq!(
            info(IDS.nullable().column(&EntityIds::WebId)),
            (ExpressionType::Uuid, ExpressionNullability::Nullable)
        );
        assert_eq!(
            info(Expression::untyped_column(
                Table::EntityIds.name().into(),
                "web_id"
            )),
            (ExpressionType::Unknown, ExpressionNullability::Nullable)
        );
    }

    #[test]
    fn left_join_nullable() {
        const IDS: Aliased<EntityIds> = Aliased::table(Table::EntityIds);
        const META: Aliased<EntityTemporalMetadata> =
            Aliased::of(Table::EntityTemporalMetadata, "meta").nullable();

        assert_eq!(
            FromItem::from(IDS)
                .left_join_on(META, Vec::<Expression>::new())
                .transpile_to_string(),
            "\"entity_ids\"\nLEFT OUTER JOIN \"entity_temporal_metadata\" AS \"meta\"\n  ON TRUE"
        );
    }

    #[test]
    #[should_panic(expected = "should be declared `nullable()`")]
    fn left_join_non_null() {
        const IDS: Aliased<EntityIds> = Aliased::table(Table::EntityIds);
        const META: Aliased<EntityTemporalMetadata> =
            Aliased::of(Table::EntityTemporalMetadata, "meta");

        let _join = FromItem::from(IDS).left_join_on(META, Vec::<Expression>::new());
    }
}
