//! Naming conventions and expression builders for continuation `LATERAL` subqueries.
//!
//! Postgres islands with at least one reachable exit back to the host interpreter compile to a
//! `CROSS JOIN LATERAL` subquery that evaluates their control-flow expression once per row and
//! returns a composite `continuation` value. Pure-filter islands inline directly into `WHERE`.
//! This module defines the aliases, column names, composite row builder, and field-access
//! expressions for continuation subqueries.

use hash_graph_postgres_store::store::postgres::query::{
    ColumnName, Expression, ExpressionCollation, ExpressionNullability, Identifier, PostgresType,
    TableName, TableReference,
};
use hashql_mir::{def::DefId, pass::execution::IslandId};

/// Continuation fields projected in the top-level `SELECT` list.
///
/// Excludes internal columns (`row` and `filter`) consumed inside the generated SQL. Each variant
/// names a column the interpreter decodes to resume control flow and bind live-out locals after an
/// island exit.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ContinuationField {
    /// Target basic block ID for an island exit.
    Block,
    /// Array of local IDs transferred on an island exit.
    Locals,
    /// Array of `jsonb` values paired positionally with [`Self::Locals`].
    Values,
}

/// Column names of the continuation `LATERAL` subquery and the `continuation` composite type.
///
/// [`Self::Entry`] names the composite column in the `LATERAL` `SELECT` list, and the remaining
/// variants name fields of the `continuation` composite type.
#[derive(Copy, Clone)]
pub(crate) enum ContinuationColumn {
    /// Composite `continuation` column in the `LATERAL` subquery (`AS "row"`).
    ///
    /// For a subquery `(SELECT <expr>::continuation AS "row") AS "continuation_0_0"`, field access
    /// renders as `("continuation_0_0"."row")."filter"`.
    Entry,
    /// Row-retention predicate (`NULL` passthrough, `TRUE` keep, `FALSE` reject).
    Filter,
    /// Target basic block ID for an island exit.
    Block,
    /// Array of local IDs transferred on an island exit.
    Locals,
    /// Array of `jsonb` values paired positionally with [`Self::Locals`].
    Values,
}

impl ContinuationColumn {
    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Entry => "row",
            Self::Filter => "filter",
            Self::Block => "block",
            Self::Locals => "locals",
            Self::Values => "values",
        }
    }

    pub(crate) fn identifier(self) -> Identifier<'static> {
        Identifier::from(self.as_str())
    }

    pub(crate) fn column_name(self) -> ColumnName<'static> {
        ColumnName::from(self.identifier())
    }
}

impl From<ContinuationField> for ContinuationColumn {
    fn from(value: ContinuationField) -> Self {
        match value {
            ContinuationField::Block => Self::Block,
            ContinuationField::Locals => Self::Locals,
            ContinuationField::Values => Self::Values,
        }
    }
}

/// Identifies a continuation `LATERAL` subquery by its MIR body and island.
///
/// Converts to a [`TableReference`] via [`Self::table_ref`] for use as the `LATERAL` alias (such as
/// `"continuation_0_1"`).
#[derive(Copy, Clone)]
pub(crate) struct ContinuationAlias {
    pub body: DefId,
    pub island: IslandId,
}

impl ContinuationAlias {
    /// Base identifier for this continuation (`continuation_{body}_{island}`).
    pub(crate) fn identifier(self) -> Identifier<'static> {
        Identifier::from(format!("continuation_{}_{}", self.body, self.island))
    }

    pub(crate) fn table_ref(self) -> TableReference<'static> {
        TableReference {
            schema: None,
            name: TableName::from(self.identifier()),
        }
    }

    /// Column alias for a decomposed field (`continuation_{body}_{island}_{field}`).
    pub(crate) fn field_identifier(self, field: ContinuationColumn) -> Identifier<'static> {
        Identifier::from(format!(
            "continuation_{}_{}_{}",
            self.body,
            self.island,
            field.as_str(),
        ))
    }

    /// Accesses `field` of the continuation composite through this `LATERAL` alias.
    ///
    /// ```sql
    /// ("continuation_<body>_<island>"."row")."<field>"
    /// ```
    pub(crate) fn field_access(self, field: ContinuationColumn) -> Expression {
        Expression::column(
            self.table_ref(),
            ContinuationColumn::Entry.column_name(),
            &PostgresType::Continuation,
            ExpressionNullability::Nullable,
            ExpressionCollation::None,
        )
        .field_access(field.column_name())
    }

    /// Builds the `WHERE` predicate for this continuation.
    ///
    /// ```sql
    /// ("continuation_<body>_<island>"."row")."filter" IS NOT FALSE
    /// ```
    ///
    /// Keeps rows where `filter` is `TRUE` or `NULL` (passthrough) and rejects only `FALSE`.
    pub(crate) fn filter_condition(self) -> Expression {
        self.field_access(ContinuationColumn::Filter).is_not_false()
    }
}

/// Fields of PostgreSQL's `continuation` composite type.
///
/// ```sql
/// ROW(<filter>, <block>, <locals>, <values>)::continuation
/// ```
///
/// Matches the composite column order `(filter boolean, block int, locals int[], values jsonb[])`
/// shared between filter lowering and result decomposition.
pub(crate) struct ContinuationRow {
    pub filter: Expression,
    pub block: Expression,
    pub locals: Expression,
    pub values: Expression,
}

impl From<ContinuationRow> for Expression {
    fn from(value: ContinuationRow) -> Self {
        Self::row([value.filter, value.block, value.locals, value.values])
            .cast(PostgresType::Continuation)
    }
}

#[cfg(test)]
mod tests {
    use hash_graph_postgres_store::store::postgres::query::{
        Constant, Expression, ExpressionType, PostgresType, Transpile as _,
    };
    use hashql_mir::{def::DefId, pass::execution::IslandId};

    use super::{ContinuationAlias, ContinuationColumn, ContinuationRow};
    use crate::postgres::SIMPLIFIER;

    fn alias(body: u32, island: u32) -> ContinuationAlias {
        ContinuationAlias {
            body: DefId::new(body),
            island: IslandId::new(island),
        }
    }

    #[test]
    fn alias_naming() {
        let alias = alias(0, 1);
        assert_eq!(alias.identifier().as_ref(), "continuation_0_1");
    }

    #[test]
    fn field_identifier_naming() {
        let alias = alias(2, 3);
        assert_eq!(
            alias.field_identifier(ContinuationColumn::Block).as_ref(),
            "continuation_2_3_block"
        );
    }

    #[test]
    fn field_access_and_filter_condition() {
        let alias = alias(7, 0);
        let block = alias.field_access(ContinuationColumn::Block);
        assert_eq!(block.info.r#type, ExpressionType::Int4);
        assert_eq!(
            block.transpile_to_string(),
            r#"("continuation_7_0"."row")."block""#
        );

        let condition = SIMPLIFIER.simplify_expression(alias.filter_condition());
        assert_eq!(condition.info.r#type, ExpressionType::Bool);
        assert_eq!(
            condition.transpile_to_string(),
            r#"("continuation_7_0"."row")."filter" IS NOT FALSE"#
        );
    }

    #[test]
    fn continuation_row_composite_cast() {
        let row = Expression::from(ContinuationRow {
            filter: Expression::from(Constant::Boolean(true)),
            block: Expression::from(Constant::Null),
            locals: Expression::array_literal([], PostgresType::Int4),
            values: Expression::array_literal([], PostgresType::JsonB),
        });

        assert_eq!(row.info.r#type, ExpressionType::Continuation);
        assert_eq!(
            row.transpile_to_string(),
            "(ROW(TRUE, NULL, ARRAY[]::int4[], ARRAY[]::jsonb[])::continuation)"
        );
    }
}
