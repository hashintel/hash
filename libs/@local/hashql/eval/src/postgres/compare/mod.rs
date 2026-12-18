//! Type-aware equality and ordering comparisons between SQL [`Expression`]s.
//!
//! Postgres rejects comparisons between types that lack a matching operator, and its built-in
//! `jsonb` ordering compares across JSON types (for example, sorting strings below numbers). The
//! helpers here inspect [`Expression::info`] and coerce operands when their types differ. Native
//! columns are kept uncast whenever possible so Postgres can still use indexes on them.
//!
//! Incompatible operand values never raise a SQL error. See [`equality()`] and [`ordering()`] for
//! the fallback value each comparison produces.

use hash_graph_postgres_store::store::postgres::query::{
    BinaryExpression, BinaryOperator, Expression, ExpressionKind, PostgresType,
};

use super::coerce::{
    Bool, Coerce as _, Float8, Int4, Int8, Jsonb, Numeric, Text, TimestampTz, Uuid, null,
    parse_string,
};

mod equality;
mod ordering;
#[cfg(test)]
mod tests;

pub(crate) use self::{
    equality::{EqualityOperand, equality},
    ordering::{ComparisonOrdering, ordering},
};

/// Which side of a binary comparison the primary operand occupies.
#[derive(Copy, Clone)]
enum OperandPlacement {
    Left,
    Right,
}

impl OperandPlacement {
    /// Orders `(primary, secondary)` into `(left, right)` according to `self`.
    const fn orient<T>(self, primary: T, secondary: T) -> (T, T) {
        match self {
            Self::Left => (primary, secondary),
            Self::Right => (secondary, primary),
        }
    }
}

/// Builds a parenthesized binary expression.
///
/// ```sql
/// (<left>) <operator> (<right>)
/// ```
fn binary(operator: BinaryOperator, left: Expression, right: Expression) -> Expression {
    Expression::new(ExpressionKind::Binary(BinaryExpression::new(
        operator,
        Box::new(left.grouped()),
        Box::new(right.grouped()),
    )))
}

/// Coerces `expression` to a runtime [`PostgresType`].
fn coerce_to(expression: Expression, target: PostgresType) -> Expression {
    match target {
        PostgresType::Bool => Bool::coerce(expression).into_expression(),
        PostgresType::Int4 => Int4::coerce(expression).into_expression(),
        PostgresType::Int8 => Int8::coerce(expression).into_expression(),
        PostgresType::Float8 => Float8::coerce(expression).into_expression(),
        PostgresType::Numeric => Numeric::coerce(expression).into_expression(),
        PostgresType::Text => Text::coerce(expression).into_expression(),
        PostgresType::Uuid => Uuid::coerce(expression).into_expression(),
        PostgresType::TimestampTz => TimestampTz::coerce(expression).into_expression(),
        PostgresType::JsonB => Jsonb::coerce(expression).into_expression(),
        PostgresType::TstzRange
        | PostgresType::JsonPath
        | PostgresType::EntityEdgeKind
        | PostgresType::EdgeDirection
        | PostgresType::PrincipalType
        | PostgresType::PolicyEffect => parse_string(expression, target),
        PostgresType::Array(_)
        | PostgresType::Vector { .. }
        | PostgresType::Bit { .. }
        | PostgresType::Continuation => null(target),
    }
}

/// Reports whether Postgres defines comparison operators for `type`.
///
/// `jsonpath` has none, and arrays inherit comparability from their element type.
fn is_comparable(r#type: &PostgresType) -> bool {
    match r#type {
        PostgresType::JsonPath => false,
        PostgresType::Array(element) => is_comparable(element),
        PostgresType::Bool
        | PostgresType::Int4
        | PostgresType::Int8
        | PostgresType::Float8
        | PostgresType::Numeric
        | PostgresType::Text
        | PostgresType::Uuid
        | PostgresType::TimestampTz
        | PostgresType::TstzRange
        | PostgresType::JsonB
        | PostgresType::Vector { .. }
        | PostgresType::Bit { .. }
        | PostgresType::EntityEdgeKind
        | PostgresType::EdgeDirection
        | PostgresType::PrincipalType
        | PostgresType::PolicyEffect
        | PostgresType::Continuation => true,
    }
}

const fn is_lossless_numeric_pair(left: &PostgresType, right: &PostgresType) -> bool {
    matches!(
        (left, right),
        (
            PostgresType::Int4 | PostgresType::Int8 | PostgresType::Numeric,
            PostgresType::Int4 | PostgresType::Int8 | PostgresType::Numeric,
        ) | (PostgresType::Int4, PostgresType::Float8)
            | (PostgresType::Float8, PostgresType::Int4)
    )
}
