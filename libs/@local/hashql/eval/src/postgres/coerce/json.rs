use hash_graph_postgres_store::store::postgres::query::{Expression, ExpressionType, PostgresType};

use super::{Coerce, Coerced, lift, numeric::exact_numeric};

/// Prepares an expression for JSON functions such as `to_jsonb` and `jsonb_build_*`.
///
/// Routes `float8` through [`exact_numeric`] and leaves all other types unchanged.
fn element(expression: Expression) -> Expression {
    if expression.info.r#type == ExpressionType::Float8 {
        exact_numeric(expression)
    } else {
        expression
    }
}

/// Conversion to SQL `jsonb`.
///
/// `float8` values pass through [`exact_numeric`] first so `to_jsonb` does not round large
/// integers. [`Coerce::coerce`] returns untyped `NULL` expressions unchanged.
pub(crate) struct Jsonb(!);

impl Coerce for Jsonb {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match expression.info.r#type.to_postgres_type() {
            Some(PostgresType::JsonB) | None => expression,
            Some(_) => element(expression).to_jsonb(),
        })
    }
}

/// Coercion of an argument for `jsonb_build_array` and `jsonb_build_object`.
///
/// Both functions convert native Postgres types directly. This coercion only routes `float8`
/// through [`exact_numeric`] (see [`Jsonb`]).
pub(crate) struct JsonbElement(!);

impl Coerce for JsonbElement {
    fn coerce(expression: Expression) -> Coerced<Self> {
        Coerced::new(element(lift(expression)))
    }
}

/// Conversion to `text` for `jsonb_build_object` keys and `jsonb_extract_path` segments.
///
/// JSON strings unwrap to their unquoted content, and other `jsonb` values serialize as JSON text.
/// [`Coerce::coerce`] casts all other types to `text`.
pub(crate) struct JsonObjectKey(!);

impl Coerce for JsonObjectKey {
    fn coerce(expression: Expression) -> Coerced<Self> {
        let expression = lift(expression);

        Coerced::new(match expression.info.r#type.to_postgres_type() {
            Some(PostgresType::Text) => expression,
            // <expression> #>> '{}'::text[]
            Some(PostgresType::JsonB) => expression.json_extract_text(),
            // (<expression>)::text
            None | Some(_) => expression.grouped().cast(PostgresType::Text),
        })
    }
}
