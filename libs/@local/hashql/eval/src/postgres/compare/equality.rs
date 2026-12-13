use hash_graph_postgres_store::store::postgres::query::{
    BinaryOperator, Constant, EqualityOperator, Expression, ExpressionKind, ExpressionType,
    PostgresType,
};

use super::{OperandPlacement, binary, coerce_to, is_comparable, is_lossless_numeric_pair};
use crate::postgres::{
    coerce::{
        Coerce as _, JsonType, Jsonb, Numeric, Uuid, has_uuid_format, json_type_is, lift, null,
    },
    types::NullDomain,
};

const fn binary_operator(operator: EqualityOperator) -> BinaryOperator {
    match operator {
        EqualityOperator::Equal => BinaryOperator::Equal,
        EqualityOperator::NotEqual => BinaryOperator::NotEqual,
    }
}

/// Operand of [`equality()`].
pub(crate) struct EqualityOperand {
    pub expression: Expression,
    pub null: NullDomain,
}

/// Tests whether `operand` itself is `NULL`.
///
/// ```sql
/// (<operand>) IS NULL
///
/// -- When `operand` is a `continuation` or a row:
/// ((<operand>)::text) IS NULL
/// ```
///
/// In SQL, `IS NULL` is also true for a non-null composite value whose fields are all `NULL`.
/// Casting a composite value to `text` yields `NULL` only when the composite value itself is
/// `NULL`.
fn is_null(operand: Expression) -> Expression {
    let operand = operand.grouped();

    if matches!(
        operand.info.r#type,
        ExpressionType::Continuation | ExpressionType::Row(_)
    ) {
        operand.cast(PostgresType::Text).is_null()
    } else {
        operand.is_null()
    }
}

/// Condition under which a [`NullMeaning::Null`] operand holds HashQL `null`.
///
/// A [`NullMeaning::Null`] operand represents HashQL `null` as SQL `NULL` or `'null'::jsonb`.
/// Separating the statically known cases lets [`null_equality`] fold comparisons with a constant
/// `null` into a single test or boolean literal and skip the both-`null` branch when an operand can
/// never be `null`.
enum NullCondition {
    /// Never holds `null` (a non-null native expression).
    Never,
    /// Always holds `null` (SQL `NULL` or `'null'::jsonb`).
    Always,
    /// Holds `null` when this predicate evaluates to `TRUE`.
    ///
    /// The predicate never evaluates to `NULL`.
    If(Expression),
}

impl NullCondition {
    /// Determines when `operand` holds HashQL `null`.
    ///
    /// ```sql
    /// -- A nullable native operand:
    /// (<operand>) IS NULL
    ///
    /// -- A nullable `jsonb` operand:
    /// (<operand>) IS NULL OR (<operand>) = 'null'::jsonb
    ///
    /// -- A non-null `jsonb` operand:
    /// (<operand>) = 'null'::jsonb
    /// ```
    ///
    /// Yields [`Self::Always`] for a `NULL` or `'null'::jsonb` expression and [`Self::Never`] for a
    /// non-null native expression.
    fn of(operand: &Expression) -> Self {
        let json_null = || Expression::from(Constant::JsonNull);

        if operand.info.nullability == ExpressionNullability::Null
            || operand.as_constant() == Some(&Constant::JsonNull)
        {
            return Self::Always;
        }

        let is_nullable = operand.info.nullability != ExpressionNullability::NonNull;
        let is_jsonb = operand.info.r#type == ExpressionType::JsonB;

        let tests = is_nullable
            .then(|| is_null(operand.clone()))
            .into_iter()
            .chain(is_jsonb.then(|| binary(BinaryOperator::Equal, operand.clone(), json_null())))
            .collect();

        Expression::disjunction(tests).map_or(Self::Never, Self::If)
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

/// Builds an `IS NULL` disjunction for nullable [`NullMeaning::Unknown`] operands.
///
/// ```sql
/// (<left>) IS NULL OR (<right>) IS NULL
/// ```
///
/// Yields `None` when no operand is both nullable and [`NullMeaning::Unknown`].
fn null_guard(operands: [&EqualityOperand; 2]) -> Option<Expression> {
    Expression::disjunction(
        operands
            .into_iter()
            .filter(|operand| {
                operand.null == NullDomain::Unknown && operand.expression.info.is_nullable()
            })
            .map(|operand| is_null(operand.expression.clone()))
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
/// Omits `<null_guard>` when it is `None`, and orders `<native>` and `<coerced>` according to
/// `placement`.
fn native_equality(
    operator: EqualityOperator,
    native: Expression,
    candidate: Expression,
    target: PostgresType,
    placement: OperandPlacement,
    null_guard: Option<Expression>,
) -> Expression {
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
            let mut equality =
                Expression::all(vec![binary(BinaryOperator::Equal, left, right), is_decided]);

            // `Expression::all` marks this expression nullable because `coerced` can be `NULL`.
            // When `coerced` is `NULL` due to a failed coercion on a non-`NULL` input, `is_decided`
            // is `FALSE`, making `NULL AND FALSE` evaluate to `FALSE`. The result is therefore
            // `NULL` only when `native` or `candidate` itself is `NULL`.
            equality.info.nullability = nullability;

            equality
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
    null_guard: Option<Expression>,
) -> Expression {
    if has_uuid_format(&text) {
        let (left, right) = placement.orient(uuid, Uuid::coerce(text).into_expression());

        binary(binary_operator(operator), left, right)
    } else {
        native_equality(
            operator,
            uuid,
            text,
            PostgresType::Uuid,
            placement,
            null_guard,
        )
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
    null_guard: Option<Expression>,
) -> Expression {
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

/// Compares the SQL values of `left` and `right`, which [`lift`] has typed.
///
/// On a row where both operands are non-`NULL`, the result is never `NULL`. The result is `NULL`
/// where `null_guard` holds. Where an operand outside `null_guard` is `NULL`, the result is `NULL`
/// or the operands compare unequal.
fn value_equality(
    operator: EqualityOperator,
    left: Expression,
    right: Expression,
    null_guard: Option<Expression>,
) -> Expression {
    let binary_operator = binary_operator(operator);

    let left_type = left.info.r#type.to_postgres_type();
    let right_type = right.info.r#type.to_postgres_type();

    match (left_type, right_type) {
        // After `lift`, an untyped operand is guaranteed to be `NULL`. Emit `NULL::bool` directly
        // because Postgres cannot resolve a comparison operator for an untyped operand.
        (None, _) | (_, None) => null(PostgresType::Bool),

        // Postgres has no comparison operators for these types.
        (Some(left_type), Some(right_type))
            if !is_comparable(&left_type) || !is_comparable(&right_type) =>
        {
            // to_jsonb(<left>) <op> to_jsonb(<right>)
            binary(
                binary_operator,
                Jsonb::coerce(left).into_expression(),
                Jsonb::coerce(right).into_expression(),
            )
        }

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
            float_jsonb_equality(operator, left, right, OperandPlacement::Left, null_guard)
        }
        (Some(PostgresType::JsonB), Some(PostgresType::Float8)) => {
            float_jsonb_equality(operator, right, left, OperandPlacement::Right, null_guard)
        }

        // `text = text` omits an explicit collation so Postgres can use an index on either side.
        (Some(left_type), Some(right_type))
            if left_type == right_type || is_lossless_numeric_pair(&left_type, &right_type) =>
        {
            binary(binary_operator, left, right)
        }

        (Some(PostgresType::Uuid), Some(PostgresType::Text)) => {
            uuid_text_equality(operator, left, right, OperandPlacement::Left, null_guard)
        }
        (Some(PostgresType::Text), Some(PostgresType::Uuid)) => {
            uuid_text_equality(operator, right, left, OperandPlacement::Right, null_guard)
        }

        (Some(PostgresType::TimestampTz), Some(PostgresType::Text)) => native_equality(
            operator,
            left,
            right,
            PostgresType::TimestampTz,
            OperandPlacement::Left,
            null_guard,
        ),
        (Some(PostgresType::Text), Some(PostgresType::TimestampTz)) => native_equality(
            operator,
            right,
            left,
            PostgresType::TimestampTz,
            OperandPlacement::Right,
            null_guard,
        ),

        (Some(left_type), Some(PostgresType::JsonB)) => {
            let target = jsonb_equality_target(&left, left_type);

            native_equality(
                operator,
                left,
                right,
                target,
                OperandPlacement::Left,
                null_guard,
            )
        }
        (Some(PostgresType::JsonB), Some(right_type)) => {
            let target = jsonb_equality_target(&right, right_type);

            native_equality(
                operator,
                right,
                left,
                target,
                OperandPlacement::Right,
                null_guard,
            )
        }

        // Fall back to comparing both operands as `jsonb`. Values with identical JSON
        // representations compare equal, and `NULL` still propagates.
        (Some(_), Some(_)) => binary(
            binary_operator,
            Jsonb::coerce(left).into_expression(),
            Jsonb::coerce(right).into_expression(),
        ),
    }
}

/// Compares two operands whose `NULL` is [`NullMeaning::Null`].
///
/// ```sql
/// -- For `=`:
/// (<value_equality> AND <left> IS NOT NULL AND <right> IS NOT NULL)
///   OR (<left is null> AND <right is null>)
///
/// -- For `!=`:
/// (<value_equality> OR <left> IS NULL OR <right> IS NULL)
///   AND NOT (<left is null> AND <right is null>)
///
/// -- When one operand is always `null`:
/// <other is null>      -- for `=`
/// NOT <other is null>  -- for `!=`
/// ```
///
/// `<operand is null>` is the test of [`NullCondition::of`]. Omits the `IS NULL` and `IS NOT NULL`
/// tests of a non-null operand, and the second term when an operand is never `null`.
fn null_equality(op: EqualityOperator, left: Expression, right: Expression) -> Expression {
    let null_if = match (NullCondition::of(&left), NullCondition::of(&right)) {
        (NullCondition::Always, other) | (other, NullCondition::Always) => {
            return match other {
                NullCondition::Never => Expression::from(Constant::Boolean(op.is_ne())),
                NullCondition::Always => Expression::from(Constant::Boolean(op.is_eq())),
                NullCondition::If(test) if op.is_eq() => test,
                NullCondition::If(test) => test.not(),
            };
        }
        (NullCondition::If(lhs), NullCondition::If(rhs)) => Some(Expression::all(vec![lhs, rhs])),
        (NullCondition::Never, NullCondition::Never | NullCondition::If(_))
        | (NullCondition::If(_), NullCondition::Never) => None,
    };

    let nullable = [&left, &right].map(|operand| {
        (operand.info.nullability != ExpressionNullability::NonNull)
            .then(|| is_null(operand.clone()))
    });

    let comparison = value_equality(op, left, right, None);

    // `=` and `!=` already compare the `'null'::jsonb` of two non-null operands as a value.
    if let [None, None] = nullable {
        return comparison;
    }

    let mut terms = Vec::with_capacity(3);
    terms.push(comparison);

    match op {
        EqualityOperator::Equal => {
            terms.extend(nullable.into_iter().flatten().map(Expression::not));
            let equal = Expression::all(terms);

            match null_if {
                Some(both_null) => Expression::any(vec![equal, both_null]),
                None => equal,
            }
        }
        EqualityOperator::NotEqual => {
            terms.extend(nullable.into_iter().flatten());
            let unequal = Expression::any(terms);

            match null_if {
                Some(both_null) => Expression::all(vec![unequal, both_null.not()]),
                None => unequal,
            }
        }
    }
}

/// Compares a [`NullMeaning::Null`] operand (`optional`) with a [`NullMeaning::Unknown`] one.
///
/// ```sql
/// -- For `=`:
/// <value_equality> AND (<optional> IS NOT NULL OR <other> IS NULL)
///
/// -- For `!=`:
/// <value_equality> OR (<optional> IS NULL AND <other> IS NOT NULL)
/// ```
///
/// Omits the test of `other` when it is non-null, and both tests when `optional` is. The equality
/// stays a top-level `AND` conjunct, as in [`native_equality`].
fn optional_equality(
    operator: EqualityOperator,
    optional: Expression,
    other: Expression,
    placement: OperandPlacement,
    null_guard: Option<Expression>,
) -> Expression {
    let is_nullable =
        |operand: &Expression| operand.info.nullability != ExpressionNullability::NonNull;

    let optional_null = is_nullable(&optional).then(|| is_null(optional.clone()));
    let other_null = is_nullable(&other).then(|| is_null(other.clone()));

    let (left, right) = placement.orient(optional, other);
    let comparison = value_equality(operator, left, right, null_guard);

    let Some(optional_null) = optional_null else {
        return comparison;
    };

    let mut terms = vec![comparison];

    match operator {
        EqualityOperator::Equal => {
            let mut decided = vec![optional_null.not()];
            decided.extend(other_null);
            terms.extend(Expression::disjunction(decided));

            Expression::all(terms)
        }
        EqualityOperator::NotEqual => {
            let mut unequal = vec![optional_null];
            unequal.extend(other_null.map(Expression::not));
            terms.extend(Expression::conjunction(unequal));

            Expression::any(terms)
        }
    }
}

/// Compares `left` and `right` for equality (`=`) or inequality (`!=`).
///
/// Operands of the same type compare directly, as do pairs of numeric types or `jsonb` values. When
/// `jsonb` is compared with a native type, `jsonb` is coerced to that type. When `text` is compared
/// with `uuid` or `timestamptz`, `text` is coerced to that type. Any other mismatched pair, or any
/// pair containing a type without Postgres comparison operators (`jsonpath` and `jsonpath[]`),
/// converts both operands to `jsonb` and compares their JSON representations.
///
/// If an operand whose `NULL` is [`NullMeaning::Unknown`] is `NULL`, the result is `NULL`. A `NULL`
/// operand whose `NULL` is [`NullMeaning::Null`] holds `null`. It compares equal to another such
/// operand that holds `null`, whether as `NULL` or as `'null'::jsonb`. Every other value compares
/// unequal to it. If coercion fails on a non-`NULL` value, the operands compare unequal (`=` yields
/// `FALSE` and `!=` yields `TRUE`).
pub(crate) fn equality(
    operator: EqualityOperator,
    left: EqualityOperand,
    right: EqualityOperand,
) -> Expression {
    let left = EqualityOperand {
        expression: lift(left.expression),
        null: left.null,
    };
    let right = EqualityOperand {
        expression: lift(right.expression),
        null: right.null,
    };

    let null_guard = null_guard([&left, &right]);

    match (left.null, right.null) {
        (NullDomain::Unknown, NullDomain::Unknown) => {
            value_equality(operator, left.expression, right.expression, null_guard)
        }
        (NullDomain::Null, NullDomain::Null) => {
            null_equality(operator, left.expression, right.expression)
        }
        (NullDomain::Null, NullDomain::Unknown) => optional_equality(
            operator,
            left.expression,
            right.expression,
            OperandPlacement::Left,
            null_guard,
        ),
        (NullDomain::Unknown, NullDomain::Null) => optional_equality(
            operator,
            right.expression,
            left.expression,
            OperandPlacement::Right,
            null_guard,
        ),
    }
}
