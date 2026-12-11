use hash_graph_postgres_store::store::postgres::query::{
    BinaryOperator, Constant, EqualityOperator, Expression, ExpressionInfo, ExpressionKind,
    ExpressionNullability, ExpressionType, PostgresType,
};

use super::{OperandPlacement, binary, coerce_to, is_lossless_numeric_pair};
use crate::postgres::coerce::{
    Coerce as _, JsonType, Jsonb, Numeric, Uuid, has_uuid_format, json_type_is, lift,
};

const fn binary_operator(operator: EqualityOperator) -> BinaryOperator {
    match operator {
        EqualityOperator::Equal => BinaryOperator::Equal,
        EqualityOperator::NotEqual => BinaryOperator::NotEqual,
    }
}

/// Chooses the coercion target for a `jsonb` operand compared with `native`.
///
/// `int4` integer literals compare as `numeric`, avoiding an `int4` range check for fractional or
/// out-of-range JSON numbers. Other operands keep their native type so indexes on columns remain
/// usable.
fn jsonb_equality_target(native: &Expression, native_type: PostgresType) -> PostgresType {
    let is_integer_literal = matches!(
        native.kind,
        ExpressionKind::Constant(Constant::U32(_) | Constant::U128(_) | Constant::I128(_))
    );

    if native_type == PostgresType::Int4 && is_integer_literal {
        PostgresType::Numeric
    } else {
        native_type
    }
}

/// Builds an `IS NULL` disjunction for the nullable operands, or `None` if all are non-null.
///
/// ```sql
/// (<left>) IS NULL OR (<right>) IS NULL
/// ```
fn null_guard(operands: [&Expression; 2]) -> Option<Expression> {
    Expression::disjunction(
        operands
            .into_iter()
            .filter(|operand| operand.info.nullability != ExpressionNullability::NonNull)
            .map(|operand| operand.clone().grouped().is_null())
            .collect(),
    )
}

/// Compares `native` against `candidate` after coercing `candidate` to `target`.
///
/// ```sql
/// -- For `=`:
/// (<native> = <coerced>) AND (<coerced> IS NOT NULL OR <null_guard>)
///
/// -- For `!=`:
/// CASE
///   WHEN <null_guard> THEN NULL
///   ELSE COALESCE(<native> != <coerced>, TRUE)
/// END
/// ```
///
/// Omits `<null_guard>` when both operands are non-null, and orders `<native>` and `<coerced>`
/// according to `placement`.
fn native_equality(
    operator: EqualityOperator,
    native: Expression,
    candidate: Expression,
    target: PostgresType,
    placement: OperandPlacement,
) -> Expression {
    let null_guard = null_guard([&native, &candidate]);

    match operator {
        EqualityOperator::Equal => {
            let nullability = native
                .info
                .nullability
                .propagate(candidate.info.nullability);

            let coerced = coerce_to(candidate, target);
            let is_converted = coerced.clone().grouped().is_not_null();

            let is_decided = match null_guard {
                Some(guard) => Expression::any(vec![is_converted, guard]),
                None => is_converted,
            };

            let (left, right) = placement.orient(native, coerced);

            // Keep the equality as a top-level `AND` conjunct rather than wrapping it in
            // `COALESCE(..., FALSE)`. In a `WHERE` clause, Postgres can then satisfy it with an
            // index on `native`.
            let equality =
                Expression::all(vec![binary(BinaryOperator::Equal, left, right), is_decided]);

            // `Expression::all` marks this expression nullable because `coerced` can be `NULL`.
            // When `coerced` is `NULL` due to a failed coercion on a non-`NULL` input, `is_decided`
            // is `FALSE`, making `NULL AND FALSE` evaluate to `FALSE`. The result is therefore
            // `NULL` only when `native` or `candidate` itself is `NULL`.
            Expression {
                info: ExpressionInfo::new(ExpressionType::Bool, nullability),
                ..equality
            }
        }
        EqualityOperator::NotEqual => {
            let (left, right) = placement.orient(native, coerce_to(candidate, target));
            let inequality =
                binary(BinaryOperator::NotEqual, left, right).coalesce(Constant::Boolean(true));

            match null_guard {
                Some(guard) => Expression::case_when(
                    [(guard, Expression::from(Constant::Null))],
                    Some(inequality),
                ),
                None => inequality,
            }
        }
    }
}

/// Compares a `uuid` against `text` for equality or inequality.
///
/// ```sql
/// -- When `text` has UUID format:
/// (<uuid>) <op> ((<text>)::uuid)
/// ```
///
/// Unformatted text delegates to [`native_equality`] with [`PostgresType::Uuid`].
fn uuid_text_equality(
    operator: EqualityOperator,
    uuid: Expression,
    text: Expression,
    placement: OperandPlacement,
) -> Expression {
    if has_uuid_format(&text) {
        let (left, right) = placement.orient(uuid, Uuid::coerce(text).into_expression());

        binary(binary_operator(operator), left, right)
    } else {
        native_equality(operator, uuid, text, PostgresType::Uuid, placement)
    }
}

/// Compares a `float8` and a `jsonb` value as `numeric`.
///
/// ```sql
/// CASE
///   WHEN <null_guard> THEN NULL
///   WHEN jsonb_typeof(<jsonb>) = 'number'
///     THEN <exact_numeric(float)> <op> (<jsonb>)::numeric
///   ELSE <FALSE for =, TRUE for !=>
/// END
/// ```
///
/// Non-numeric `jsonb` values compare unequal (`=` yields `FALSE` and `!=` yields `TRUE`).
fn float_jsonb_equality(
    operator: EqualityOperator,
    float: Expression,
    jsonb: Expression,
    placement: OperandPlacement,
) -> Expression {
    let null_guard = null_guard([&float, &jsonb]);

    let is_number = json_type_is(&jsonb, JsonType::Number);
    let (left, right) = placement.orient(
        Numeric::coerce(float).into_expression(),
        jsonb.grouped().cast(PostgresType::Numeric),
    );

    let comparison = binary(binary_operator(operator), left, right);
    let otherwise = matches!(operator, EqualityOperator::NotEqual);

    let conditions = null_guard
        .map(|guard| (guard, Expression::from(Constant::Null)))
        .into_iter()
        .chain([(is_number, comparison)]);

    Expression::case_when(
        conditions,
        Some(Expression::from(Constant::Boolean(otherwise))),
    )
}

/// Compares `left` and `right` for equality (`=`) or inequality (`!=`).
///
/// Operands of the same type compare directly, as do pairs of numeric types or `jsonb` values. When
/// `jsonb` is compared with a native type, `jsonb` is coerced to that type. When `text` is compared
/// with `uuid` or `timestamptz`, `text` is coerced to that type. Any other mismatched pair is
/// converted to `jsonb`, where values of different JSON types compare unequal.
///
/// If either operand is `NULL`, the result is `NULL`. If coercion fails on a non-`NULL` value, the
/// operands compare unequal (`=` yields `FALSE` and `!=` yields `TRUE`).
pub(crate) fn equality(
    operator: EqualityOperator,
    left: Expression,
    right: Expression,
) -> Expression {
    let left = lift(left);
    let right = lift(right);

    let binary_operator = binary_operator(operator);

    let left_type = left.info.r#type.to_postgres_type();
    let right_type = right.info.r#type.to_postgres_type();

    match (left_type, right_type) {
        // after `lift`, an untyped operand is guaranteed to be `NULL`.
        (None, _) | (_, None) => binary(binary_operator, left, right),

        // Postgres compares two `jsonb` values by JSON type and value: `1 = "1"` is `FALSE`.
        (Some(PostgresType::JsonB), Some(PostgresType::JsonB)) => {
            binary(binary_operator, left, right)
        }

        // `float8` cannot distinguish 2⁵³ from 2⁵³ + 1, and `numeric` can overflow `float8`.
        // Compare both sides as `numeric`.
        (Some(PostgresType::Float8), Some(PostgresType::Int8 | PostgresType::Numeric)) => binary(
            binary_operator,
            Numeric::coerce(left).into_expression(),
            right,
        ),
        (Some(PostgresType::Int8 | PostgresType::Numeric), Some(PostgresType::Float8)) => binary(
            binary_operator,
            left,
            Numeric::coerce(right).into_expression(),
        ),

        (Some(PostgresType::Float8), Some(PostgresType::JsonB)) => {
            float_jsonb_equality(operator, left, right, OperandPlacement::Left)
        }
        (Some(PostgresType::JsonB), Some(PostgresType::Float8)) => {
            float_jsonb_equality(operator, right, left, OperandPlacement::Right)
        }

        // `text = text` omits an explicit collation so Postgres can use an index on either side.
        (Some(left_type), Some(right_type))
            if left_type == right_type || is_lossless_numeric_pair(&left_type, &right_type) =>
        {
            binary(binary_operator, left, right)
        }

        (Some(PostgresType::Uuid), Some(PostgresType::Text)) => {
            uuid_text_equality(operator, left, right, OperandPlacement::Left)
        }
        (Some(PostgresType::Text), Some(PostgresType::Uuid)) => {
            uuid_text_equality(operator, right, left, OperandPlacement::Right)
        }

        (Some(PostgresType::TimestampTz), Some(PostgresType::Text)) => native_equality(
            operator,
            left,
            right,
            PostgresType::TimestampTz,
            OperandPlacement::Left,
        ),
        (Some(PostgresType::Text), Some(PostgresType::TimestampTz)) => native_equality(
            operator,
            right,
            left,
            PostgresType::TimestampTz,
            OperandPlacement::Right,
        ),

        (Some(left_type), Some(PostgresType::JsonB)) => {
            let target = jsonb_equality_target(&left, left_type);

            native_equality(operator, left, right, target, OperandPlacement::Left)
        }
        (Some(PostgresType::JsonB), Some(right_type)) => {
            let target = jsonb_equality_target(&right, right_type);

            native_equality(operator, right, left, target, OperandPlacement::Right)
        }

        // Values of incompatible types compare unequal. Converting both to `jsonb` yields `FALSE`
        // for `=` and `TRUE` for `!=`, while preserving `NULL` propagation.
        (Some(_), Some(_)) => binary(
            binary_operator,
            Jsonb::coerce(left).into_expression(),
            Jsonb::coerce(right).into_expression(),
        ),
    }
}
