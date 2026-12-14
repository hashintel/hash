//! Checked SQL coercions for [`Expression`] operands.
//!
//! Query values are either native Postgres types or `jsonb` values whose JSON type can vary from
//! row to row. Postgres aborts the query when a cast fails. Coercions guard the value before
//! casting and evaluate to `NULL` when conversion is not possible.
//!
//! Each coercion is a type implementing [`Coerce`], named for its target SQL type.
//! [`Coerce::coerce`] inspects [`Expression::info`] and emits runtime checks only when the
//! expression's static type or text format does not already guarantee a valid conversion. Coercions
//! convert an untyped non-`NULL` operand with `to_jsonb` first and check it like any other `jsonb`
//! value.
//!
//! [`Jsonb`], [`JsonbElement`] and [`JsonObjectKey`] accept every value and never evaluate to
//! `NULL` on a non-`NULL` input.

use core::marker::PhantomData;

use hash_graph_postgres_store::store::postgres::query::{
    Constant, Expression, ExpressionNullability, ExpressionType, PostgresType, TextFormat,
    TextLiteral,
};

mod json;
mod numeric;
#[cfg(test)]
mod tests;

pub(crate) use self::{
    json::{JsonObjectKey, Jsonb, JsonbElement},
    numeric::{BitwiseInt8, BitwiseNumeric, Float8, Int4, Int8, IntegralNumeric, Numeric},
};

/// Converts an untyped expression to `jsonb` via `to_jsonb`.
///
/// ```sql
/// to_jsonb(<expression>)
/// ```
///
/// `to_jsonb` accepts any SQL value, allowing coercions to inspect it at run time. `lift` returns
/// `NULL` expressions and expressions already carrying a [`PostgresType`] unchanged.
pub(super) fn lift(expression: Expression) -> Expression {
    if expression.info.nullability == ExpressionNullability::Null
        || expression.info.r#type.has_postgres_type()
    {
        expression
    } else {
        expression.to_jsonb()
    }
}

/// Builds a typed `NULL` literal.
///
/// ```sql
/// NULL::<type>
/// ```
pub(super) fn null(r#type: PostgresType) -> Expression {
    Expression::from(Constant::Null).cast(r#type)
}

pub(super) const fn has_uuid_format(expression: &Expression) -> bool {
    matches!(
        expression.info.r#type,
        ExpressionType::Text {
            format: Some(TextFormat::Uuid),
        }
    )
}

/// Runtime JSON type checked against `jsonb_typeof`.
#[derive(Copy, Clone)]
pub(super) enum JsonType {
    Boolean,
    Number,
    String,
}

impl JsonType {
    const fn name(self) -> TextLiteral {
        const BOOLEAN: TextLiteral = TextLiteral::new("boolean").expect("should not contain NUL");
        const NUMBER: TextLiteral = TextLiteral::new("number").expect("should not contain NUL");
        const STRING: TextLiteral = TextLiteral::new("string").expect("should not contain NUL");

        match self {
            Self::Boolean => BOOLEAN,
            Self::Number => NUMBER,
            Self::String => STRING,
        }
    }
}

/// Checks the runtime JSON type of a `jsonb` expression.
///
/// ```sql
/// jsonb_typeof(<jsonb>) = '<expected>'::text
/// ```
pub(super) fn json_type_is(jsonb: &Expression, expected: JsonType) -> Expression {
    jsonb
        .clone()
        .json_typeof()
        .equal(Expression::from(Constant::Text(expected.name())))
}

/// Casts a `CASE` expression that already yields `NULL` for values invalid for `target`.
///
/// ```sql
/// (<guarded>)::<target>
/// ```
pub(super) fn guarded_cast(guarded: Expression, target: PostgresType) -> Expression {
    // During planning with bound parameters, Postgres constant-folds casts of constant expressions
    // even inside a `CASE` branch whose condition is non-constant. Because `pg_input_is_valid` is
    // `STABLE`, the planner defers evaluating a `CASE` whose condition calls it, along with every
    // cast applied to that `CASE`, until execution. Therefore the cast must wrap the `CASE`
    // expression and never appear inside a `THEN` branch.
    guarded.grouped().cast(target)
}

/// Parses a `text` expression as `target`, returning `NULL` if Postgres rejects the input.
///
/// ```sql
/// (CASE WHEN pg_input_is_valid(<text>, '<target>') THEN <text> END)::<target>
/// ```
fn parse(text: Expression, target: PostgresType) -> Expression {
    let is_valid = text.clone().pg_input_is_valid(target.clone());

    guarded_cast(Expression::case_when([(is_valid, text)], None), target)
}

/// Parses `text` or a JSON string as `target`, evaluating to `NULL` otherwise.
///
/// ```sql
/// -- When `expression` is `jsonb`:
/// (CASE
///   WHEN jsonb_typeof(<expression>) = 'string'
///    AND pg_input_is_valid(<expression> #>> '{}'::text[], '<target>')
///   THEN <expression> #>> '{}'::text[]
/// END)::<target>
/// ```
///
/// Returns `expression` unchanged when it already has type `target`, and parses `text` inputs
/// directly. Invalid input and values of any other type evaluate to `NULL`.
pub(super) fn parse_string(expression: Expression, target: PostgresType) -> Expression {
    let expression = lift(expression);

    if expression.info.r#type.is_postgres_type(&target) {
        return expression;
    }

    match &expression.info.r#type {
        ExpressionType::Text { .. } => parse(expression, target),
        ExpressionType::JsonB => {
            let is_string = json_type_is(&expression, JsonType::String);
            let text = expression.json_extract_text();
            let is_valid = text.clone().pg_input_is_valid(target.clone());
            let is_input = Expression::all(vec![is_string, is_valid]);

            guarded_cast(Expression::case_when([(is_input, text)], None), target)
        }
        ExpressionType::Unknown
        | ExpressionType::Untyped
        | ExpressionType::Array(_)
        | ExpressionType::Bool
        | ExpressionType::Int4
        | ExpressionType::Int8
        | ExpressionType::Float8
        | ExpressionType::Numeric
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
        | ExpressionType::Row(_) => null(target),
    }
}

/// Rejects non-canonical UUID strings by requiring `text` to equal `uuid::text`.
///
/// ```sql
/// CASE WHEN <text> = (<uuid>)::text THEN <uuid> END
/// ```
fn canonical_uuid(text: Expression, uuid: Expression) -> Expression {
    let is_canonical = text
        .grouped()
        .equal(uuid.clone().grouped().cast(PostgresType::Text));

    Expression::case_when([(is_canonical, uuid)], None)
}

/// An [`Expression`] produced by the coercion `T`.
pub(crate) struct Coerced<T: ?Sized> {
    expression: Expression,
    _marker: PhantomData<fn() -> T>,
}

impl<T: ?Sized> Coerced<T> {
    const fn new(expression: Expression) -> Self {
        Self {
            expression,
            _marker: PhantomData,
        }
    }

    pub(crate) fn into_expression(self) -> Expression {
        self.expression
    }
}

/// Coercion of an [`Expression`] to the SQL type represented by `Self`.
pub(crate) trait Coerce {
    fn coerce(expression: Expression) -> Coerced<Self>;
}

/// Coercion to SQL `bool`.
///
/// Converts JSON booleans, native numeric values (as `value != 0`), and `text` accepted by Postgres
/// as `bool`. Every other value, including JSON numbers and strings, evaluates to `NULL`.
pub(crate) struct Bool(!);

impl Coerce for Bool {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Bool => expression,
            ExpressionType::JsonB => {
                // CASE WHEN jsonb_typeof(<expr>) = 'boolean' THEN (<expr>)::bool END
                let is_boolean = json_type_is(&expression, JsonType::Boolean);

                Expression::case_when(
                    [(is_boolean, expression.grouped().cast(PostgresType::Bool))],
                    None,
                )
            }
            ExpressionType::Int4 | ExpressionType::Int8 | ExpressionType::Numeric => {
                // (<expr>) != 0
                expression.grouped().not_equal(Constant::U32(0))
            }
            // (<expr>) != 0::float8
            ExpressionType::Float8 => expression
                .grouped()
                .not_equal(Expression::from(Constant::U32(0)).cast(PostgresType::Float8)),
            ExpressionType::Text { .. } => parse(expression, PostgresType::Bool),
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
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
            | ExpressionType::Row(_) => null(PostgresType::Bool),
        })
    }
}

impl Coerced<Bool> {
    /// Replaces `NULL` results with `FALSE`, returning non-null expressions unchanged.
    ///
    /// ```sql
    /// COALESCE(<expression>, FALSE)
    /// ```
    pub(crate) fn or_false(self) -> Expression {
        match self.expression.info.nullability {
            ExpressionNullability::NonNull => self.expression,
            ExpressionNullability::Nullable | ExpressionNullability::Null => {
                self.expression.coalesce(Constant::Boolean(false))
            }
        }
    }
}

/// Coercion to SQL `text`.
///
/// Extracts the unquoted content of a JSON string and casts `uuid` values to `text`. Every other
/// value evaluates to `NULL`.
pub(crate) struct Text(!);

impl Coerce for Text {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Text { .. } => expression,
            ExpressionType::JsonB => {
                // CASE WHEN jsonb_typeof(<expr>) = 'string' THEN <expr> #>> '{}'::text[] END
                let is_string = json_type_is(&expression, JsonType::String);

                Expression::case_when([(is_string, expression.json_extract_text())], None)
            }
            // (<expr>)::text
            ExpressionType::Uuid => expression.grouped().cast(PostgresType::Text),
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Int4
            | ExpressionType::Int8
            | ExpressionType::Float8
            | ExpressionType::Numeric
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
            | ExpressionType::Row(_) => null(PostgresType::Text),
        })
    }
}

/// Coercion to SQL `uuid`.
///
/// Accepts `text` and JSON strings only in Postgres's canonical lowercase hyphenated UUID format.
/// Every other value, including non-canonical UUID representations that a direct `uuid` cast would
/// accept, evaluates to `NULL`.
pub(crate) struct Uuid(!);

impl Coerce for Uuid {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match &expression.info.r#type {
            ExpressionType::Uuid => expression,
            ExpressionType::Text {
                format: Some(TextFormat::Uuid),
            } => {
                // (<expr>)::uuid
                expression.grouped().cast(PostgresType::Uuid)
            }
            ExpressionType::Text { .. } => {
                let uuid = parse(expression.clone(), PostgresType::Uuid);

                canonical_uuid(expression, uuid)
            }
            ExpressionType::JsonB => {
                let text = expression.clone().json_extract_text();
                let uuid = parse_string(expression, PostgresType::Uuid);

                canonical_uuid(text, uuid)
            }
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Bool
            | ExpressionType::Int4
            | ExpressionType::Int8
            | ExpressionType::Float8
            | ExpressionType::Numeric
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
            | ExpressionType::Row(_) => null(PostgresType::Uuid),
        })
    }
}

/// Coercion to SQL `timestamptz`.
///
/// Converts `text` and JSON strings that Postgres accepts as `timestamptz` input. Every other value
/// evaluates to `NULL`.
pub(crate) struct TimestampTz(!);

impl Coerce for TimestampTz {
    fn coerce(expression: Expression) -> Coerced<Self> {
        Coerced::new(parse_string(expression, PostgresType::TimestampTz))
    }
}
