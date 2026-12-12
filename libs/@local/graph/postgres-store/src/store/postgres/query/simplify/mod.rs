//! Simplification of SQL [`Expression`]s under the three-valued logic of Postgres.
//!
//! Lowering a query composes its [`Expression`] from parts that know nothing of each other. The
//! result carries connectives with constant operands, `CASE` expressions whose conditions are
//! already decided, casts to the type an operand has, and an [`ExpressionKind::Grouped`] wrapper
//! around every operand. [`Simplifier`] rewrites such a tree into a smaller one with the same
//! value. [`Parenthesizer`] then removes the wrappers and adds the parentheses that the grammar
//! of Postgres requires.
//!
//! [`Simplifier::simplify_statement`], [`Simplifier::simplify_select_statement`] and
//! [`Simplifier::simplify_expression`] run both passes.
//!
//! # Soundness
//!
//! The result of a rewrite evaluates to the value of the original for every row, `NULL` included,
//! and raises an error only for a row where the original could. These properties of an operand
//! decide whether a rewrite applies to it:
//!
//! - An operand is *error-free* if evaluating it cannot raise an error. Postgres does not promise
//!   an evaluation order for the operands of `AND` and `OR`. A rewrite removes an operand that may
//!   have been evaluated only if it is error-free, and it never moves an operand that can raise out
//!   of the `CASE` arm that guards it.
//! - An operand is *deterministic* if every occurrence of it in a row evaluates to the same value.
//!   A rewrite merges two equal operands only if they are deterministic.
//! - An operand is *non-null* if its [`ExpressionNullability`] says so. `x AND NOT x` is `NULL`
//!   rather than `FALSE` for a `NULL` operand, and the rewrites below that rely on a complement
//!   require a non-null one.
//!
//! # Rewrites
//!
//! Each rule for `AND` has a mirror image for `OR`, which exchanges the two connectives and
//! `TRUE` with `FALSE`.
//!
//! ## Connectives
//!
//! - **Flattening**: `(x AND y) AND z` → `x AND y AND z`
//! - **Identity**: `x AND TRUE` → `x`
//! - **Idempotence**: `x AND x` → `x`, for a deterministic `x`
//! - **Annihilator**: `x AND FALSE` → `FALSE`, for an error-free `x`
//! - **Complement**: `x AND NOT x` → `FALSE`, for a non-null `x` and error-free operands
//! - **Absorption**: `x AND (x OR y)` → `x`, for a deterministic `x` and an error-free `y`
//! - **Resolution**: `x AND (NOT x OR y)` → `x AND y`, for a non-null, deterministic `x`
//! - **Factoring**: `(x OR y) AND (x OR z)` → `x OR (y AND z)`, for a deterministic, error-free `x`
//!
//! ## `CASE`
//!
//! - **Dead arms**: an arm whose condition is `FALSE` or `NULL` is removed, and so is every arm
//!   after one whose condition is `TRUE`
//! - **Nested `ELSE`**: `CASE WHEN a THEN x ELSE CASE WHEN b THEN y END END` → `CASE WHEN a THEN x
//!   WHEN b THEN y END`
//! - **Nested `THEN`**: `CASE WHEN a THEN CASE WHEN b THEN x END END` → `CASE WHEN a AND b THEN x
//!   END`, for an error-free `b`
//! - **Equal results**: `CASE WHEN a THEN x WHEN b THEN x END` → `CASE WHEN a OR b THEN x END`, for
//!   an error-free `b`, and a trailing arm with the result of the `ELSE` is removed
//! - **Boolean results**: `CASE WHEN c THEN TRUE ELSE FALSE END` → `c` for a non-null `c`, and
//!   `COALESCE(c, FALSE)` otherwise
//!
//! ## Operators and functions
//!
//! - **Constant folding**: `NOT TRUE` → `FALSE`, `1 < 2` → `TRUE`, `'a' = 'b'` → `FALSE`, `'a'
//!   COLLATE "C" < 'b'` → `TRUE`, `NULL IS NULL` → `TRUE`, `NULL = x` → `NULL`
//! - **Double negation**: `NOT NOT x` → `x`
//! - **Boolean comparisons**: `x = TRUE` → `x`, `x = FALSE` → `NOT x`
//! - **Null tests**: `x IS NULL` → `FALSE` for a non-null, error-free `x`, and `x IS NOT FALSE` →
//!   `x` for a non-null `x`
//! - **`COALESCE`**: `COALESCE(NULL, y)` → `y`, `COALESCE(x, NULL)` → `x`, `COALESCE(x, x)` → `x`,
//!   and `COALESCE(x, y)` → `x` for a non-null `x`
//! - **Casts**: `x::t` → `x` for an `x` of type `t`, `(NULL::s)::t` → `NULL::t`, and
//!   `(x::text)::uuid` → `x` for a `uuid`
//! - **JSON**: `to_jsonb(x)` → `x` for a `jsonb`, `to_jsonb(x) #>> '{}'` → `x` for a `text`, and
//!   `jsonb_typeof(to_jsonb(x))` → `'number'` for a non-null integer
//! - **Concatenation**: `(x || y) || z` → `x || y || z`
//!
//! A `WHERE TRUE` clause is removed.
//!
//! # Types
//!
//! Postgres infers the type of a parameter and of a `NULL` literal from the expression around
//! them. A rewrite that removes that expression leaves a cast in its place, so that
//! `$1 AND TRUE` becomes `$1::bool`. The results of a `CASE` and the arguments of a `COALESCE`
//! resolve to one type, and what remains of them is cast to it where the branch that decided the
//! type is gone.

use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, Constant, Expression, ExpressionKind, ExpressionNullability,
    ExpressionType, Fold, Function, PostgresType, SelectStatement, SimpleSelect, Statement,
    TextFormat, TextLiteral, UnaryExpression, UnaryOperator, VariadicExpression, VariadicOperator,
    fold,
};

mod analysis;
mod case_when;
mod common_type;
mod comparison;
mod connective;
mod parenthesize;
#[cfg(test)]
mod tests;

pub use self::parenthesize::Parenthesizer;
use self::{
    analysis::{
        is_deterministic, is_json_null_literal, is_total, is_total_null, requires_explicit_cast,
    },
    case_when::Case,
    common_type::CommonType,
    comparison::Comparison,
    connective::Connective,
};

const fn text(value: &'static str) -> Constant {
    Constant::Text(TextLiteral::new(value).expect("should not contain NUL"))
}

/// Pass that rewrites every [`Expression`] of a statement into a smaller one with the same value.
///
/// The [module documentation](self) lists the rewrites and the conditions under which each one
/// applies.
pub struct Simplifier;

impl Simplifier {
    /// Simplifies and parenthesizes every expression in `statement`.
    #[must_use]
    pub fn simplify_statement(statement: Statement) -> Statement {
        let Ok(simplified) = Self.fold_statement(statement);

        Parenthesizer::parenthesize_statement(simplified)
    }

    /// Simplifies and parenthesizes every expression in `statement`.
    #[must_use]
    pub fn simplify_select_statement(statement: SelectStatement) -> SelectStatement {
        let Ok(simplified) = Self.fold_select_statement(statement);

        Parenthesizer::parenthesize_select_statement(simplified)
    }

    /// Simplifies and parenthesizes `expression`.
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::{
    ///     Constant, Expression, JoinType, Simplifier, Table, Transpile as _, table::EntityEditions,
    /// };
    ///
    /// let archived = Expression::typed_column(
    ///     Table::EntityEditions.name().into(),
    ///     &EntityEditions::Archived,
    ///     JoinType::Inner,
    /// );
    /// let expression = Expression::case_when(
    ///     [(archived, Constant::Boolean(true).into())],
    ///     Some(Constant::Boolean(false).into()),
    /// );
    ///
    /// assert_eq!(
    ///     Simplifier::simplify_expression(expression).transpile_to_string(),
    ///     r#""entity_editions"."archived""#
    /// );
    /// ```
    #[must_use]
    pub fn simplify_expression(expression: Expression) -> Expression {
        let Ok(simplified) = Self.fold_expression(expression);

        Parenthesizer::parenthesize_expression(simplified)
    }

    /// Builds the simplest `AND` of `operands`.
    ///
    /// Only the connectives at the top of each operand are rewritten, and the result is not
    /// parenthesized. No operands give `TRUE`.
    #[must_use]
    pub fn conjunction(operands: impl IntoIterator<Item = Expression>) -> Expression {
        Connective::And.reduce(operands)
    }

    /// Builds the simplest `OR` of `operands`.
    ///
    /// Only the connectives at the top of each operand are rewritten, and the result is not
    /// parenthesized. No operands give `FALSE`.
    #[must_use]
    pub fn disjunction(operands: impl IntoIterator<Item = Expression>) -> Expression {
        Connective::Or.reduce(operands)
    }

    fn simplify_node(Expression { kind, info }: Expression) -> Expression {
        match kind {
            ExpressionKind::Grouped(inner) => inner.into_ungrouped(),
            ExpressionKind::Cast(inner, target) => Self::simplify_cast(*inner, target),
            ExpressionKind::Function(function) => Self::simplify_function(function),
            ExpressionKind::Unary(unary) => Self::simplify_unary(unary),
            ExpressionKind::Binary(binary) => Self::simplify_binary(binary),
            ExpressionKind::Variadic(variadic) => Self::simplify_variadic(variadic),
            ExpressionKind::CaseWhen {
                conditions,
                else_result,
            } => Case::new(conditions, else_result.map(|boxed| *boxed))
                .simplify(CommonType::undetermined()),
            kind @ (ExpressionKind::ColumnReference(_)
            | ExpressionKind::Parameter(_)
            | ExpressionKind::Constant(_)
            | ExpressionKind::Window(..)
            | ExpressionKind::Collate(..)
            | ExpressionKind::FieldAccess { .. }
            | ExpressionKind::ArrayElement { .. }
            | ExpressionKind::ArraySlice { .. }
            | ExpressionKind::Row(_)
            | ExpressionKind::Select(_)
            | ExpressionKind::Exists(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..)) => Expression { kind, info },
        }
    }

    fn simplify_cast(inner: Expression, target: PostgresType) -> Expression {
        let inner = inner.into_ungrouped();

        if requires_explicit_cast(&inner) {
            return inner.cast(target);
        }

        // (NULL::s)::t => NULL::t
        if inner.is_null_constant() {
            return Expression::from(Constant::Null).cast(target);
        }

        // x::t => x
        if inner.info.r#type.to_postgres_type().as_ref() == Some(&target) {
            return inner;
        }

        if let ExpressionKind::Cast(nested, through) = &inner.kind {
            let nested = nested.ungrouped();

            // (x::text)::uuid => x
            let is_uuid_through_text = matches!(
                (&nested.info.r#type, through, &target),
                (ExpressionType::Uuid, PostgresType::Text, PostgresType::Uuid)
            );

            // (x::uuid)::text => x
            //
            // Postgres prints a `uuid` in one format, and only a text in that format is the text
            // of the `uuid` it parses to.
            let is_text_through_uuid = matches!(
                (&nested.info.r#type, through, &target),
                (
                    ExpressionType::Text {
                        format: Some(TextFormat::Uuid)
                    },
                    PostgresType::Uuid,
                    PostgresType::Text
                )
            );

            if (is_uuid_through_text || is_text_through_uuid) && !requires_explicit_cast(nested) {
                return nested.clone();
            }
        }

        inner.cast(target)
    }

    /// Returns `expression` in a form that Postgres types as `bool`.
    fn ensure_bool(expression: Expression) -> Expression {
        let expression = expression.into_ungrouped();

        if expression.info.r#type == ExpressionType::Bool
            && !matches!(expression.kind, ExpressionKind::Parameter(_))
        {
            expression
        } else {
            Self::simplify_cast(expression, PostgresType::Bool)
        }
    }

    fn simplify_not(inner: Expression) -> Expression {
        let inner = inner.into_ungrouped();

        // NOT TRUE => FALSE
        if let Some(&Constant::Boolean(value)) = inner.as_constant() {
            return Constant::Boolean(!value).into();
        }

        // NOT NULL => NULL
        if is_total_null(&inner) {
            return Expression::from(Constant::Null).cast(PostgresType::Bool);
        }

        // NOT NOT x => x
        if let ExpressionKind::Unary(UnaryExpression {
            op: UnaryOperator::Not,
            expr,
        }) = inner.kind
        {
            return Self::ensure_bool(*expr);
        }

        Self::unary(UnaryOperator::Not, inner)
    }

    fn simplify_unary(UnaryExpression { op, expr }: UnaryExpression) -> Expression {
        let inner = expr.into_ungrouped();

        match op {
            UnaryOperator::Not => Self::simplify_not(inner),
            // NULL IS NULL => TRUE
            UnaryOperator::IsNull if is_total_null(&inner) => Constant::Boolean(true).into(),
            // x IS NULL => FALSE
            UnaryOperator::IsNull
                if inner.info.nullability == ExpressionNullability::NonNull && is_total(&inner) =>
            {
                Constant::Boolean(false).into()
            }
            UnaryOperator::IsNull => inner.is_null(),
            UnaryOperator::IsNotFalse => Self::simplify_is_not_false(inner),
            UnaryOperator::Negate | UnaryOperator::BitwiseNot => Self::unary(op, inner),
        }
    }

    fn simplify_is_not_false(inner: Expression) -> Expression {
        // TRUE IS NOT FALSE => TRUE
        if let Some(&Constant::Boolean(value)) = inner.as_constant() {
            return Constant::Boolean(value).into();
        }

        // NULL IS NOT FALSE => TRUE
        if is_total_null(&inner) {
            return Constant::Boolean(true).into();
        }

        // x IS NOT FALSE => x
        if inner.info.nullability == ExpressionNullability::NonNull
            && inner.info.r#type == ExpressionType::Bool
            && !matches!(inner.kind, ExpressionKind::Parameter(_))
        {
            return inner;
        }

        Self::unary(UnaryOperator::IsNotFalse, inner)
    }

    fn simplify_binary(BinaryExpression { op, left, right }: BinaryExpression) -> Expression {
        let (left, right) = (left.into_ungrouped(), right.into_ungrouped());

        let Some(comparison) = Comparison::from_operator(op) else {
            return Self::binary(op, left, right);
        };

        // NULL = x => NULL
        if (is_total_null(&left) && is_total(&right)) || (is_total_null(&right) && is_total(&left))
        {
            return Expression::from(Constant::Null).cast(PostgresType::Bool);
        }

        if let Some(result) = comparison.evaluate(&left, &right) {
            return Constant::Boolean(result).into();
        }

        // x = TRUE => x
        // x = FALSE => NOT x
        if matches!(comparison, Comparison::Equal | Comparison::NotEqual) {
            for (constant, operand) in [(&right, &left), (&left, &right)] {
                if let Some(&Constant::Boolean(value)) = constant.as_constant()
                    && operand.info.r#type == ExpressionType::Bool
                {
                    return if value == (comparison == Comparison::Equal) {
                        Self::ensure_bool(operand.clone())
                    } else {
                        Self::simplify_not(operand.clone())
                    };
                }
            }
        }

        Self::binary(op, left, right)
    }

    fn simplify_coalesce(primary: Expression, fallback: Expression) -> Expression {
        let (primary, fallback) = (primary.into_ungrouped(), fallback.into_ungrouped());
        let common_type = CommonType::of([&primary, &fallback]);

        // COALESCE(NULL, y) => y
        if is_total_null(&primary) {
            return common_type.coerce(fallback);
        }

        // COALESCE(x, y) => x, for a non-null x
        // COALESCE(x, NULL) => x
        // COALESCE(x, x) => x
        if primary.info.nullability == ExpressionNullability::NonNull
            || is_total_null(&fallback)
            || (primary == fallback && is_deterministic(&primary))
        {
            return common_type.coerce(primary);
        }

        // COALESCE(COALESCE(x, y), z) => COALESCE(x, y), for a non-null y
        // COALESCE(COALESCE(x, y), y) => COALESCE(x, y)
        if let ExpressionKind::Function(Function::Coalesce(inner_primary, inner_fallback)) =
            &primary.kind
            && (inner_fallback.info.nullability == ExpressionNullability::NonNull
                || (**inner_fallback == fallback && is_deterministic(inner_fallback)))
        {
            let inner =
                Self::simplify_coalesce((**inner_primary).clone(), (**inner_fallback).clone());

            return common_type.coerce(inner);
        }

        primary.coalesce(fallback)
    }

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other function is left as it is"
    )]
    fn simplify_function(function: Function) -> Expression {
        match function {
            Function::ToJson(inner) => Self::simplify_to_json(inner.into_ungrouped()),
            Function::JsonExtractText(inner) => {
                Self::simplify_json_extract_text(inner.into_ungrouped())
            }
            Function::JsonTypeof(inner) => Self::simplify_json_typeof(inner.into_ungrouped()),
            Function::Coalesce(primary, fallback) => Self::simplify_coalesce(*primary, *fallback),
            function => function.into(),
        }
    }

    fn simplify_to_json(inner: Expression) -> Expression {
        // to_jsonb(x) => x
        if inner.info.r#type == ExpressionType::JsonB {
            return inner;
        }

        // to_jsonb(NULL) => NULL::jsonb
        if inner.is_null_constant() {
            return Expression::from(Constant::Null).cast(PostgresType::JsonB);
        }

        Function::ToJson(Box::new(inner)).into()
    }

    fn simplify_json_extract_text(inner: Expression) -> Expression {
        // NULL #>> '{}' => NULL::text
        // 'null'::jsonb #>> '{}' => NULL::text
        if inner.is_null_constant() || is_json_null_literal(&inner) {
            return Expression::from(Constant::Null).cast(PostgresType::Text);
        }

        if let ExpressionKind::Function(Function::ToJson(argument)) = &inner.kind {
            let argument = argument.ungrouped();

            // to_jsonb(x) #>> '{}' => x
            if matches!(argument.info.r#type, ExpressionType::Text { .. }) {
                return argument.clone();
            }

            // to_jsonb(x) #>> '{}' => x::text
            if argument.info.r#type == ExpressionType::Uuid {
                return Self::simplify_cast(argument.clone(), PostgresType::Text);
            }
        }

        inner.json_extract_text()
    }

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "`jsonb_typeof` is known for the listed types alone"
    )]
    fn simplify_json_typeof(inner: Expression) -> Expression {
        // jsonb_typeof('null'::jsonb) => 'null'
        if is_json_null_literal(&inner) {
            return text("null").into();
        }

        // jsonb_typeof(NULL) => NULL::text
        if inner.is_null_constant() {
            return Expression::from(Constant::Null).cast(PostgresType::Text);
        }

        if let ExpressionKind::Function(Function::ToJson(argument)) = &inner.kind
            && argument.info.nullability == ExpressionNullability::NonNull
            && is_total(argument)
        {
            // `float8` and `numeric` are missing here: `to_jsonb` turns their `NaN` into the
            // string `"NaN"`.
            let name = match argument.info.r#type {
                ExpressionType::Bool => Some("boolean"),
                ExpressionType::Int4 | ExpressionType::Int8 => Some("number"),
                ExpressionType::Text { .. } | ExpressionType::Uuid => Some("string"),
                _ => None,
            };

            // jsonb_typeof(to_jsonb(x)) => 'number'
            if let Some(name) = name {
                return text(name).into();
            }
        }

        inner.json_typeof()
    }

    fn simplify_variadic(VariadicExpression { op, exprs }: VariadicExpression) -> Expression {
        match op {
            VariadicOperator::And => Connective::And.reduce(exprs),
            VariadicOperator::Or => Connective::Or.reduce(exprs),
            VariadicOperator::Concatenate => Self::simplify_concatenate(exprs),
        }
    }

    fn simplify_concatenate(operands: Vec<Expression>) -> Expression {
        let mut flattened = Vec::with_capacity(operands.len());

        // (x || y) || z => x || y || z
        for operand in operands {
            match operand.into_ungrouped() {
                Expression {
                    kind:
                        ExpressionKind::Variadic(VariadicExpression {
                            op: VariadicOperator::Concatenate,
                            exprs,
                        }),
                    ..
                } => flattened.extend(exprs),
                operand => flattened.push(operand),
            }
        }

        if flattened.len() == 1
            && let Some(only) = flattened.pop()
        {
            return only;
        }

        Expression::concatenate(flattened)
    }

    fn unary(op: UnaryOperator, expr: Expression) -> Expression {
        Expression::new(ExpressionKind::Unary(UnaryExpression {
            op,
            expr: Box::new(expr),
        }))
    }

    fn binary(op: BinaryOperator, left: Expression, right: Expression) -> Expression {
        Expression::new(ExpressionKind::Binary(BinaryExpression {
            op,
            left: Box::new(left),
            right: Box::new(right),
        }))
    }
}

impl Fold for Simplifier {
    type Output<T> = Result<T, !>;
    type Residual = Result<!, !>;

    fn fold_simple_select(&mut self, select: SimpleSelect) -> Result<SimpleSelect, !> {
        let Ok(mut select) = fold::walk_simple_select(self, select);

        // WHERE clause optimization: remove boolean-true constants
        if select
            .where_clause
            .as_ref()
            .and_then(Expression::as_constant)
            == Some(&Constant::Boolean(true))
        {
            select.where_clause = None;
        }

        Ok(select)
    }

    fn fold_expression(&mut self, expression: Expression) -> Result<Expression, !> {
        let stated = expression.info.nullability;
        let Ok(walked) = fold::walk_expression(self, expression);
        let mut simplified = Self::simplify_node(walked);

        // simplification preserves nullability, but `derive` is deliberately conservative
        simplified.info.nullability = simplified.info.nullability.meet(stated);

        Ok(simplified)
    }
}
