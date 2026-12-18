use hash_graph_postgres_store::store::postgres::query::{
    Constant, Expression, ExpressionType, PostgresType, TextLiteral,
};

use super::{Coerce, Coerced, JsonType, guarded_cast, json_type_is, lift, null, parse};

/// Converts a `float8` expression to `numeric` without rounding integers in `(-2¹²⁸, 2¹²⁸)`.
///
/// ```sql
/// CASE
///   WHEN <float> >= -(2^52) AND <float> <= 2^52 AND trunc(<float>) = <float>
///     THEN (<float>)::int8::numeric
///   WHEN <float> > -(2^128)::float8 AND <float> < (2^128)::float8 AND trunc(<float>) = <float>
///     THEN (q_high::int8::numeric * (2^84)::numeric)
///        + (q_mid::int8::numeric  * (2^42)::numeric)
///        + q_low::int8::numeric
///   ELSE (<float>)::text::numeric
/// END
/// ```
///
/// Integers with `|x| < 2¹²⁸` keep every digit. Fractional values, values with `|x| ≥ 2¹²⁸`, `NaN`
/// and infinities fall back to casting through `text`.
pub(super) fn exact_numeric(float: Expression) -> Expression {
    // A direct `float8::numeric` cast rounds to 15 decimal digits, and `float8::text` switches to
    // rounded scientific notation at 10¹⁵. Integers in `[-2⁵², 2⁵²]` cast exactly via `int8`.
    // Larger integers in `(-2¹²⁸, 2¹²⁸)` are decomposed in base 2⁴² into three `int8` limbs, `q₂ ·
    // 2⁸⁴ + q₁ · 2⁴² + q₀`, using `trunc` toward zero. Because each quotient has magnitude below
    // 2⁴⁴, every limb is exact in the 53-bit `float8` significand and fits in `int8`.
    const TWO_POW_52: i128 = 1_i128 << 52;
    const TWO_POW_42: i128 = 1_i128 << 42;
    const TWO_POW_84: i128 = 1_i128 << 84;
    const NEG_TWO_POW_128: TextLiteral =
        TextLiteral::new("-340282366920938463463374607431768211456")
            .expect("should not contain NUL");
    const POS_TWO_POW_128: TextLiteral =
        TextLiteral::new("340282366920938463463374607431768211456")
            .expect("should not contain NUL");

    let value = float.grouped();

    let in_small_integer_range = Expression::all(vec![
        value
            .clone()
            .greater_or_equal(Expression::from(Constant::I128(-TWO_POW_52))),
        value
            .clone()
            .less_or_equal(Expression::from(Constant::I128(TWO_POW_52))),
        value.clone().trunc().equal(value.clone()),
    ]);
    let small_exact = value
        .clone()
        .cast(PostgresType::Int8)
        .cast(PostgresType::Numeric);

    let negative_bound =
        Expression::from(Constant::Text(NEG_TWO_POW_128)).cast(PostgresType::Float8);
    let positive_bound =
        Expression::from(Constant::Text(POS_TWO_POW_128)).cast(PostgresType::Float8);
    let in_large_integer_range = Expression::all(vec![
        value.clone().greater(negative_bound),
        value.clone().less(positive_bound),
        value.clone().trunc().equal(value.clone()),
    ]);

    let limb_high_float = Expression::from(Constant::I128(TWO_POW_84)).cast(PostgresType::Float8);
    let limb_mid_float = Expression::from(Constant::I128(TWO_POW_42)).cast(PostgresType::Float8);
    let limb_high_numeric =
        Expression::from(Constant::I128(TWO_POW_84)).cast(PostgresType::Numeric);
    let limb_mid_numeric = Expression::from(Constant::I128(TWO_POW_42)).cast(PostgresType::Numeric);

    let high_quotient = value.clone().divide(limb_high_float.clone()).trunc();
    let high_remainder = value
        .clone()
        .subtract(high_quotient.clone().multiply(limb_high_float).grouped())
        .grouped();
    let mid_quotient = high_remainder
        .clone()
        .divide(limb_mid_float.clone())
        .trunc();
    let low_quotient = high_remainder
        .subtract(mid_quotient.clone().multiply(limb_mid_float).grouped())
        .grouped();

    let high_term = high_quotient
        .cast(PostgresType::Int8)
        .cast(PostgresType::Numeric)
        .multiply(limb_high_numeric)
        .grouped();
    let mid_term = mid_quotient
        .cast(PostgresType::Int8)
        .cast(PostgresType::Numeric)
        .multiply(limb_mid_numeric)
        .grouped();
    let low_term = low_quotient
        .cast(PostgresType::Int8)
        .cast(PostgresType::Numeric);

    let large_exact = high_term.add(mid_term).grouped().add(low_term);

    let text_fallback = value.cast(PostgresType::Text).cast(PostgresType::Numeric);

    Expression::case_when(
        [
            (in_small_integer_range, small_exact),
            (in_large_integer_range, large_exact),
        ],
        Some(text_fallback),
    )
}

/// Casts an integral `numeric` in `minimum..=maximum` to `target`, or yields `NULL`.
///
/// ```sql
/// CASE
///   WHEN floor(<numeric>) = <numeric>
///    AND <numeric> >= <minimum>::numeric
///    AND <numeric> <= <maximum>::numeric
///   THEN (<numeric>)::<target>
/// END
/// ```
fn integer_in_range(
    numeric: Expression,
    minimum: i128,
    maximum: i128,
    target: PostgresType,
) -> Expression {
    let value = numeric.grouped();

    // In Postgres `numeric`, `NaN > Infinity > finite > -Infinity`. `floor` leaves `NaN` and both
    // infinities unchanged. The finite bounds reject all three.
    let is_in_range = Expression::all(vec![
        value.clone().floor().equal(value.clone()),
        value.clone().greater_or_equal(
            Expression::from(Constant::I128(minimum)).cast(PostgresType::Numeric),
        ),
        value
            .clone()
            .less_or_equal(Expression::from(Constant::I128(maximum)).cast(PostgresType::Numeric)),
    ]);

    Expression::case_when([(is_in_range, value.cast(target))], None)
}

/// Casts an integral `numeric` in `i32::MIN..=i32::MAX` to `int4`, or yields `NULL`.
fn int4_in_range(numeric: Expression) -> Expression {
    integer_in_range(
        numeric,
        i128::from(i32::MIN),
        i128::from(i32::MAX),
        PostgresType::Int4,
    )
}

/// Casts an integral `numeric` in `i64::MIN..=i64::MAX` to `int8`, or yields `NULL`.
fn int8_in_range(numeric: Expression) -> Expression {
    integer_in_range(
        numeric,
        i128::from(i64::MIN),
        i128::from(i64::MAX),
        PostgresType::Int8,
    )
}

/// Yields `numeric` when it has no fractional part, or `NULL` otherwise.
///
/// ```sql
/// CASE WHEN floor(<numeric>) = <numeric> THEN <numeric> END
/// ```
///
/// `floor` passes `NaN` and infinities through unchanged. Use [`finite_integral`] when the input
/// may contain non-finite values.
fn integral(numeric: Expression) -> Expression {
    let is_integral = numeric.clone().floor().equal(numeric.clone());

    Expression::case_when([(is_integral, numeric)], None)
}

/// Yields `numeric` when it is finite with no fractional part, or `NULL` otherwise.
///
/// ```sql
/// CASE
///   WHEN <numeric> != 'NaN'::text::numeric
///    AND <numeric> != 'Infinity'::text::numeric
///    AND <numeric> != '-Infinity'::text::numeric
///    AND floor(<numeric>) = <numeric>
///   THEN <numeric>
/// END
/// ```
fn finite_integral(numeric: Expression) -> Expression {
    const NAN: TextLiteral = TextLiteral::new("NaN").expect("should not contain NUL");
    const INFINITY: TextLiteral = TextLiteral::new("Infinity").expect("should not contain NUL");
    const NEG_INFINITY: TextLiteral =
        TextLiteral::new("-Infinity").expect("should not contain NUL");

    let value = numeric.grouped();

    let is_finite_integral = Expression::all(vec![
        value
            .clone()
            .not_equal(Expression::from(Constant::Text(NAN)).cast(PostgresType::Numeric)),
        value
            .clone()
            .not_equal(Expression::from(Constant::Text(INFINITY)).cast(PostgresType::Numeric)),
        value
            .clone()
            .not_equal(Expression::from(Constant::Text(NEG_INFINITY)).cast(PostgresType::Numeric)),
        value.clone().floor().equal(value.clone()),
    ]);

    Expression::case_when([(is_finite_integral, value)], None)
}

/// Coercion to SQL `int4`.
///
/// Converts numbers (native or JSON) that are integers in `i32::MIN..=i32::MAX`, and `text`
/// accepted by Postgres as `int4`. Every other value evaluates to `NULL`.
pub(crate) struct Int4(!);

impl Coerce for Int4 {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Int4 => expression,
            ExpressionType::Int8 | ExpressionType::Numeric => {
                int4_in_range(expression.grouped().cast(PostgresType::Numeric))
            }
            ExpressionType::Float8 => int4_in_range(exact_numeric(expression)),
            ExpressionType::JsonB => {
                // CASE WHEN jsonb_typeof(<expr>) = 'number'
                //   THEN <int4_in_range((<expr>)::numeric)>
                // END
                let is_number = json_type_is(&expression, JsonType::Number);

                let numeric = expression.grouped().cast(PostgresType::Numeric);

                Expression::case_when([(is_number, int4_in_range(numeric))], None)
            }
            ExpressionType::Text { .. } => parse(expression, PostgresType::Int4),
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => null(PostgresType::Int4),
        })
    }
}

/// Coercion to SQL `int8`.
///
/// Converts numbers (native or JSON) that are integers in `i64::MIN..=i64::MAX`, and `text`
/// accepted by Postgres as `int8`. Every other value evaluates to `NULL`.
pub(crate) struct Int8(!);

impl Coerce for Int8 {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Int8 => expression,
            ExpressionType::Int4 => expression.grouped().cast(PostgresType::Int8),
            ExpressionType::Numeric => int8_in_range(expression),
            ExpressionType::Float8 => int8_in_range(exact_numeric(expression)),
            ExpressionType::JsonB => {
                // CASE WHEN jsonb_typeof(<expr>) = 'number'
                //   THEN <int8_in_range((<expr>)::numeric)>
                // END
                let is_number = json_type_is(&expression, JsonType::Number);

                let numeric = expression.grouped().cast(PostgresType::Numeric);

                Expression::case_when([(is_number, int8_in_range(numeric))], None)
            }
            ExpressionType::Text { .. } => parse(expression, PostgresType::Int8),
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => null(PostgresType::Int8),
        })
    }
}

/// Coercion to SQL `int8` for bitwise operands.
///
/// Converts `bool` and JSON booleans to `0` or `1`. Every other value follows [`Int8`].
pub(crate) struct BitwiseInt8(!);

impl Coerce for BitwiseInt8 {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            // (<expr>)::int4::int8
            ExpressionType::Bool => expression
                .grouped()
                .cast(PostgresType::Int4)
                .cast(PostgresType::Int8),
            ExpressionType::JsonB => {
                // CASE
                //   WHEN jsonb_typeof(<expr>) = 'boolean' THEN (<expr>)::bool::int4::int8
                //   WHEN jsonb_typeof(<expr>) = 'number' THEN <int8_in_range((<expr>)::numeric)>
                // END
                let is_boolean = json_type_is(&expression, JsonType::Boolean);
                let is_number = json_type_is(&expression, JsonType::Number);

                let value = expression.grouped();

                let boolean = value
                    .clone()
                    .cast(PostgresType::Bool)
                    .cast(PostgresType::Int4)
                    .cast(PostgresType::Int8);
                let number = int8_in_range(value.cast(PostgresType::Numeric));

                Expression::case_when([(is_boolean, boolean), (is_number, number)], None)
            }
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Int4
            | ExpressionType::Int8
            | ExpressionType::Float8
            | ExpressionType::Numeric
            | ExpressionType::Text { .. }
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => Int8::coerce(expression).into_expression(),
        })
    }
}

/// Coercion to SQL `float8`.
///
/// Converts numbers (native or JSON) that fit in `float8` without overflow or underflow, and `text`
/// accepted by Postgres as `float8`. Every other value evaluates to `NULL`.
pub(crate) struct Float8(!);

impl Coerce for Float8 {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Float8 => expression,
            ExpressionType::Int4 | ExpressionType::Int8 => {
                expression.grouped().cast(PostgresType::Float8)
            }
            ExpressionType::Numeric => {
                // (CASE WHEN pg_input_is_valid((<expr>)::text, 'float8') THEN <expr> END)::float8
                let is_valid = expression
                    .clone()
                    .grouped()
                    .cast(PostgresType::Text)
                    .pg_input_is_valid(PostgresType::Float8);

                guarded_cast(
                    Expression::case_when([(is_valid, expression)], None),
                    PostgresType::Float8,
                )
            }
            ExpressionType::JsonB => {
                // (CASE
                //   WHEN jsonb_typeof(<expr>) = 'number'
                //    AND pg_input_is_valid(<expr> #>> '{}'::text[], 'float8')
                //   THEN <expr>
                // END)::float8
                let is_number = json_type_is(&expression, JsonType::Number);
                let is_valid = expression
                    .clone()
                    .json_extract_text()
                    .pg_input_is_valid(PostgresType::Float8);
                let is_float = Expression::all(vec![is_number, is_valid]);

                guarded_cast(
                    Expression::case_when([(is_float, expression)], None),
                    PostgresType::Float8,
                )
            }
            ExpressionType::Text { .. } => parse(expression, PostgresType::Float8),
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => null(PostgresType::Float8),
        })
    }
}

/// Coercion to SQL `numeric`.
///
/// Converts numbers (native or JSON), routing `float8` through [`exact_numeric`] to preserve exact
/// integer digits, and `text` accepted by Postgres as `numeric`. Every other value evaluates to
/// `NULL`.
pub(crate) struct Numeric(!);

impl Coerce for Numeric {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Numeric => expression,
            ExpressionType::Int4 | ExpressionType::Int8 => {
                expression.grouped().cast(PostgresType::Numeric)
            }
            ExpressionType::Float8 => exact_numeric(expression),
            ExpressionType::JsonB => {
                // CASE WHEN jsonb_typeof(<expr>) = 'number' THEN (<expr>)::numeric END
                let is_number = json_type_is(&expression, JsonType::Number);

                let numeric = expression.grouped().cast(PostgresType::Numeric);

                Expression::case_when([(is_number, numeric)], None)
            }
            ExpressionType::Text { .. } => parse(expression, PostgresType::Numeric),
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => null(PostgresType::Numeric),
        })
    }
}

/// Coercion to an integral SQL `numeric`.
///
/// Converts finite numbers (native or JSON) with no fractional part, and `text` that parses to one.
/// Every other value, including `NaN` and infinities, evaluates to `NULL`.
pub(crate) struct IntegralNumeric(!);

impl Coerce for IntegralNumeric {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Int4 | ExpressionType::Int8 => {
                expression.grouped().cast(PostgresType::Numeric)
            }
            ExpressionType::Numeric => finite_integral(expression),
            ExpressionType::Float8 => finite_integral(exact_numeric(expression)),
            ExpressionType::JsonB => {
                // CASE WHEN jsonb_typeof(<expr>) = 'number' THEN <integral((<expr>)::numeric)> END
                let is_number = json_type_is(&expression, JsonType::Number);

                let numeric = expression.grouped().cast(PostgresType::Numeric);

                Expression::case_when([(is_number, integral(numeric))], None)
            }
            ExpressionType::Text { .. } => {
                finite_integral(parse(expression, PostgresType::Numeric))
            }
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => null(PostgresType::Numeric),
        })
    }
}

/// Coercion to an integral SQL `numeric` for bitwise operands.
///
/// Converts `bool` and JSON booleans to `0` or `1`. Every other value follows [`IntegralNumeric`].
pub(crate) struct BitwiseNumeric(!);

impl Coerce for BitwiseNumeric {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            // (<expr>)::int4::numeric
            ExpressionType::Bool => expression
                .grouped()
                .cast(PostgresType::Int4)
                .cast(PostgresType::Numeric),
            ExpressionType::JsonB => {
                // CASE
                //   WHEN jsonb_typeof(<expr>) = 'boolean' THEN (<expr>)::bool::int4::numeric
                //   WHEN jsonb_typeof(<expr>) = 'number' THEN <integral((<expr>)::numeric)>
                // END
                let is_boolean = json_type_is(&expression, JsonType::Boolean);
                let is_number = json_type_is(&expression, JsonType::Number);

                let value = expression.grouped();

                let boolean = value
                    .clone()
                    .cast(PostgresType::Bool)
                    .cast(PostgresType::Int4)
                    .cast(PostgresType::Numeric);
                let number = integral(value.cast(PostgresType::Numeric));

                Expression::case_when([(is_boolean, boolean), (is_number, number)], None)
            }
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Int4
            | ExpressionType::Int8
            | ExpressionType::Float8
            | ExpressionType::Numeric
            | ExpressionType::Text { .. }
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => IntegralNumeric::coerce(expression).into_expression(),
        })
    }
}
