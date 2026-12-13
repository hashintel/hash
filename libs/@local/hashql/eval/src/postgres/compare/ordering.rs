use hash_graph_postgres_store::store::postgres::query::{
    BinaryOperator, Collation, Expression, PostgresType,
};

use super::{OperandPlacement, binary, coerce_to, is_comparable, is_lossless_numeric_pair};
use crate::postgres::coerce::{
    Bool, Coerce as _, JsonType, Numeric, Text, TimestampTz, Uuid, has_uuid_format, json_type_is,
    lift, null,
};

/// Ordering comparison operator: `<`, `<=`, `>` or `>=`.
pub(crate) enum ComparisonOrdering {
    Less,
    LessOrEqual,
    Greater,
    GreaterOrEqual,
}

impl ComparisonOrdering {
    const fn into_binary_operator(self) -> BinaryOperator {
        match self {
            Self::Less => BinaryOperator::Less,
            Self::LessOrEqual => BinaryOperator::LessOrEqual,
            Self::Greater => BinaryOperator::Greater,
            Self::GreaterOrEqual => BinaryOperator::GreaterOrEqual,
        }
    }
}

/// Known JSON scalar type shared by two `jsonb` ordering operands.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum ScalarOrderingDomain {
    /// Both operands are JSON numbers and compare as `numeric`.
    Numeric,
    /// Both operands are JSON strings and compare as `text` by code point.
    Text,
    /// Both operands are JSON booleans and compare as `bool`, with `FALSE` before `TRUE`.
    Bool,
}

/// Applies `"C"` collation so `text` compares by code point in any database locale.
///
/// ```sql
/// (<text>) COLLATE "C"
/// ```
fn collate(text: Expression) -> Expression {
    text.grouped().collate(Collation::C)
}

/// Chooses the coercion target for a `jsonb` operand ordered against `native_type`.
///
/// `int4` and `int8` widen to `numeric` so fractional or out-of-range JSON numbers still compare
/// instead of coercing to `NULL`.
fn jsonb_ordering_target(native_type: PostgresType) -> PostgresType {
    if matches!(native_type, PostgresType::Int4 | PostgresType::Int8) {
        PostgresType::Numeric
    } else {
        native_type
    }
}

/// Orders a `uuid` against `text`.
///
/// ```sql
/// /* When `text` has UUID format: */
/// (<uuid>) <op> ((<text>)::uuid)
///
/// /* Otherwise: */
/// ((<uuid>)::text COLLATE "C") <op> (<text> COLLATE "C")
/// ```
///
/// Compares as `uuid` when `text` carries UUID format. Otherwise casts `uuid` to `text` and
/// compares both by code point.
fn uuid_text_ordering(
    operator: BinaryOperator,
    uuid: Expression,
    text: Expression,
    placement: OperandPlacement,
) -> Expression {
    let (left, right) = if has_uuid_format(&text) {
        placement.orient(uuid, Uuid::coerce(text).into_expression())
    } else {
        placement.orient(
            collate(uuid.grouped().cast(PostgresType::Text)),
            collate(text),
        )
    };

    binary(operator, left, right)
}

/// Orders two `jsonb` expressions, using `domain` when known or dispatching by `jsonb_typeof`.
///
/// ```sql
/// /* When `domain` is `None`: */
/// CASE
///   WHEN jsonb_typeof(<left>) = 'number'  AND jsonb_typeof(<right>) = 'number'
///     THEN (<left>)::numeric <op> (<right>)::numeric
///   WHEN jsonb_typeof(<left>) = 'string'  AND jsonb_typeof(<right>) = 'string'
///     THEN (<left> #>> '{}'::text[] COLLATE "C") <op> (<right> #>> '{}'::text[] COLLATE "C")
///   WHEN jsonb_typeof(<left>) = 'boolean' AND jsonb_typeof(<right>) = 'boolean'
///     THEN (<left>)::bool <op> (<right>)::bool
/// END
/// ```
fn jsonb_ordering(
    operator: BinaryOperator,
    left: Expression,
    right: Expression,
    domain: Option<ScalarOrderingDomain>,
) -> Expression {
    match domain {
        Some(ScalarOrderingDomain::Numeric) => binary(
            operator,
            Numeric::coerce(left).into_expression(),
            Numeric::coerce(right).into_expression(),
        ),
        Some(ScalarOrderingDomain::Text) => binary(
            operator,
            collate(Text::coerce(left).into_expression()),
            collate(Text::coerce(right).into_expression()),
        ),
        Some(ScalarOrderingDomain::Bool) => binary(
            operator,
            Bool::coerce(left).into_expression(),
            Bool::coerce(right).into_expression(),
        ),
        None => {
            let both = |expected| {
                Expression::all(vec![
                    json_type_is(&left, expected),
                    json_type_is(&right, expected),
                ])
            };

            let left_value = left.clone().grouped();
            let right_value = right.clone().grouped();

            let numbers = binary(
                operator,
                left_value.clone().cast(PostgresType::Numeric),
                right_value.clone().cast(PostgresType::Numeric),
            );
            let strings = binary(
                operator,
                collate(left.clone().json_extract_text()),
                collate(right.clone().json_extract_text()),
            );
            let booleans = binary(
                operator,
                left_value.cast(PostgresType::Bool),
                right_value.cast(PostgresType::Bool),
            );

            Expression::case_when(
                [
                    (both(JsonType::Number), numbers),
                    (both(JsonType::String), strings),
                    (both(JsonType::Boolean), booleans),
                ],
                None,
            )
        }
    }
}

/// Compares `left` and `right` using `<`, `<=`, `>` or `>=`.
///
/// Numbers compare by value, booleans with `FALSE < TRUE`, and `text` by Unicode code point.
/// Comparing `jsonb` against a native type coerces the `jsonb` operand to that type (widening
/// `int4` and `int8` to `numeric`). Comparing `text` against `timestamptz` coerces `text` to
/// `timestamptz`. Comparing `uuid` against `text` orders as `uuid` if the text carries UUID format,
/// and as code-point-ordered `text` otherwise.
///
/// Without `domain`, two `jsonb` operands compare only when both are numbers, both are strings, or
/// both are booleans. Supplying `domain` coerces both operands to that domain instead.
///
/// Evaluates to `NULL` when either operand is `NULL`, when coercion fails, or when the operand
/// types are not comparable.
pub(crate) fn ordering(
    operator: ComparisonOrdering,
    left: Expression,
    right: Expression,
    domain: Option<ScalarOrderingDomain>,
) -> Expression {
    let left = lift(left);
    let right = lift(right);

    let operator = operator.into_binary_operator();

    let left_type = left.info.r#type.to_postgres_type();
    let right_type = right.info.r#type.to_postgres_type();

    match (left_type, right_type) {
        // Postgres has no comparison operators for these types.
        (Some(left_type), Some(right_type))
            if !is_comparable(&left_type) || !is_comparable(&right_type) =>
        {
            null(PostgresType::Bool)
        }

        (Some(PostgresType::Text), Some(PostgresType::Text)) => {
            binary(operator, collate(left), collate(right))
        }

        (Some(PostgresType::Float8), Some(PostgresType::Int8 | PostgresType::Numeric)) => {
            binary(operator, Numeric::coerce(left).into_expression(), right)
        }
        (Some(PostgresType::Int8 | PostgresType::Numeric), Some(PostgresType::Float8)) => {
            binary(operator, left, Numeric::coerce(right).into_expression())
        }

        (Some(PostgresType::Float8), Some(PostgresType::JsonB))
        | (Some(PostgresType::JsonB), Some(PostgresType::Float8)) => binary(
            operator,
            Numeric::coerce(left).into_expression(),
            Numeric::coerce(right).into_expression(),
        ),

        (Some(left_type), Some(right_type))
            if left_type == right_type && left_type != PostgresType::JsonB
                || is_lossless_numeric_pair(&left_type, &right_type) =>
        {
            binary(operator, left, right)
        }

        (Some(PostgresType::Uuid), Some(PostgresType::Text)) => {
            uuid_text_ordering(operator, left, right, OperandPlacement::Left)
        }
        (Some(PostgresType::Text), Some(PostgresType::Uuid)) => {
            uuid_text_ordering(operator, right, left, OperandPlacement::Right)
        }

        (Some(PostgresType::TimestampTz), Some(PostgresType::Text)) => {
            binary(operator, left, TimestampTz::coerce(right).into_expression())
        }
        (Some(PostgresType::Text), Some(PostgresType::TimestampTz)) => {
            binary(operator, TimestampTz::coerce(left).into_expression(), right)
        }

        (Some(PostgresType::JsonB), Some(PostgresType::JsonB)) => {
            jsonb_ordering(operator, left, right, domain)
        }

        (Some(left_type), Some(PostgresType::JsonB)) => {
            let target = jsonb_ordering_target(left_type);
            let right = coerce_to(right, target.clone());

            if target == PostgresType::Text {
                binary(operator, collate(left), collate(right))
            } else {
                binary(operator, left, right)
            }
        }
        (Some(PostgresType::JsonB), Some(right_type)) => {
            let target = jsonb_ordering_target(right_type);
            let left = coerce_to(left, target.clone());

            if target == PostgresType::Text {
                binary(operator, collate(left), collate(right))
            } else {
                binary(operator, left, right)
            }
        }

        // after `lift`, any untyped operand evaluates to `NULL`, and other remaining pairs
        // have no ordering. Emit `NULL::bool` directly because Postgres cannot resolve an operator
        // for untyped or incompatible operands.
        (None, _) | (_, None) | (Some(_), Some(_)) => null(PostgresType::Bool),
    }
}
