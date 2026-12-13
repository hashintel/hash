use super::super::{Expression, ExpressionType, derive::result_type};
use crate::store::postgres::query::{CatalogType, PostgresType, ScalarType};

/// Reports whether casting any `source` value to `target` cannot raise an error.
pub(super) fn is_infallible_conversion(source: &ExpressionType, target: &PostgresType) -> bool {
    // every type can cast to `text` (falling back to its output function).
    // - https://www.postgresql.org/docs/current/sql-createcast.html#SQL-CREATECAST-NOTES
    let is_text_target = *target == PostgresType::Text;

    // casting to the operand's own type is a no-op.
    // - https://www.postgresql.org/docs/current/sql-createcast.html#SQL-CREATECAST-NOTES
    let is_own_type = source.to_postgres_type().as_ref() == Some(target);

    // integers fit every wider numeric type, `float8` fits `numeric` (which holds `NaN` and both
    // infinities), and `bool` <-> `int4` converts every value.
    // - https://www.postgresql.org/docs/current/datatype-numeric.html
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/int.c
    let is_total_conversion = matches!(
        (source, target),
        (
            ExpressionType::Int4,
            PostgresType::Int8 | PostgresType::Float8 | PostgresType::Numeric | PostgresType::Bool
        ) | (
            ExpressionType::Int8,
            PostgresType::Float8 | PostgresType::Numeric
        ) | (ExpressionType::Float8, PostgresType::Numeric)
            | (ExpressionType::Bool, PostgresType::Int4)
    );

    // array casts convert element by element, keeping dimensions and `NULL` elements.
    // - https://github.com/postgres/postgres/blob/REL_18_1/src/backend/parser/parse_coerce.c
    let is_elementwise = matches!(
        (source, target),
        (ExpressionType::Array(source), PostgresType::Array(target))
            if is_infallible_conversion(source, target)
    );

    // any of those always succeeds.
    is_text_target || is_own_type || is_total_conversion || is_elementwise
}

pub(super) const fn has_dimensions(mut target: &PostgresType) -> bool {
    while let PostgresType::Array(element) = target {
        target = element;
    }

    matches!(
        target,
        PostgresType::Vector {
            dimensions: Some(_)
        }
    )
}

/// Reports whether casting `operand` to `target` is guaranteed not to raise an error.
pub(super) fn is_infallible_cast(operand: &Expression, target: &PostgresType) -> bool {
    // `NULL` casts always yield `NULL`.
    // - ISO/IEC 9075:1992, 6.10 <cast specification>, General Rule 2 a
    let is_null = operand.is_null_constant();

    is_null || is_infallible_conversion(&operand.info.r#type, target)
}

/// Reports whether passing `operand` to an operator that takes `argument` cannot raise an error.
pub(super) fn is_infallible_argument(operand: &Expression, argument: CatalogType) -> bool {
    let r#type = &operand.info.r#type;

    // an untyped `NULL` takes the argument type.
    // - https://www.postgresql.org/docs/current/typeconv-oper.html
    let is_untyped = operand.is_sql_unknown();

    // the type is passed as-is if it matches the argument type.
    let is_argument_type = r#type.to_catalog_type() == Some(argument);

    // a composite value is passed as `record` unchanged.
    // - https://www.postgresql.org/docs/current/datatype-pseudo.html
    let is_record = argument.scalar == ScalarType::Record && !argument.array && r#type.is_row();

    // Postgres converts every other operand to the argument type first.
    // - https://www.postgresql.org/docs/current/typeconv-oper.html
    let converts = ExpressionType::from(argument)
        .to_postgres_type()
        .is_some_and(|target| is_infallible_conversion(r#type, &target));

    is_untyped || is_argument_type || is_record || converts
}

/// Reports whether converting every branch to their common type cannot raise an error.
///
/// `CASE` and `COALESCE` convert each result to the type [`result_type`] resolves.
pub(super) fn is_infallible_union<'branch>(
    branches: impl IntoIterator<Item = &'branch Expression, IntoIter: Clone>,
) -> bool {
    let mut typed = branches
        .into_iter()
        .filter(|branch| !branch.is_sql_unknown());

    // a single typed branch decides the type and is not converted.
    if typed.clone().nth(1).is_none() {
        return true;
    }

    let common = result_type(typed.clone());

    // branches of unknown type hide the conversion between them.
    if common == ExpressionType::Unknown {
        return false;
    }

    typed.all(|branch| {
        branch.info.r#type == common
            || common
                .to_postgres_type()
                .is_some_and(|target| is_infallible_conversion(&branch.info.r#type, &target))
    })
}
