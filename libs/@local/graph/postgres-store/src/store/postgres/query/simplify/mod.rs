//! Simplification of SQL [`Expression`]s under Postgres three-valued logic.
//!
//! Query lowering composes [`Expression`]s from independent pieces, leaving behind constant
//! connectives, statically decided `CASE` arms, redundant casts, and [`ExpressionKind::Grouped`]
//! wrappers around every operand. [`Simplifier`] rewrites these trees into smaller equivalent
//! expressions. [`Parenthesizer`] then strips redundant wrappers and inserts only the parentheses
//! Postgres's grammar requires.
//!
//! [`Simplifier::simplify_statement`], [`Simplifier::simplify_select_statement`] and
//! [`Simplifier::simplify_expression`] run both passes.
//!
//! # Soundness
//!
//! Every rewrite preserves the value of the original expression on every row (including `NULL`)
//! and raises an error only on rows where the original could. Rewrite eligibility depends on these
//! operand properties:
//!
//! - **Error-free**: evaluating the operand cannot raise an error. Postgres does not guarantee an
//!   evaluation order for `AND` and `OR` operands, and a rewrite never hoists a fallible operand
//!   out of a guarding `CASE` arm.
//! - **Removable**: the operand is error-free and contains no aggregate or set-returning function
//!   belonging to its enclosing query (dropping either would change row count). A rewrite drops an
//!   evaluated operand only when it is removable.
//! - **Deterministic**: repeated evaluation within the same row always produces the same value.
//!   Rewrites merge duplicate occurrences only when the operand is deterministic.
//! - **Non-null**: [`ExpressionNullability::NonNull`] holds. Complement rewrites such as `x AND NOT
//!   x` → `FALSE` require a non-null operand because `NULL AND NOT NULL` evaluates to `NULL`.
//!
//! # Rewrites
//!
//! ## Connectives
//!
//! Each rule for `AND` mirrors `OR` by swapping the two connectives and `TRUE`/`FALSE`.
//!
//! ```sql
//! (x AND y) AND z        => x AND y AND z     -- flattening
//! x AND TRUE             => x                 -- identity
//! x AND x                => x                 -- idempotence (deterministic x)
//! x AND FALSE            => FALSE             -- annihilator (removable terms)
//! x AND NOT x            => FALSE             -- complement (non-null x, removable terms)
//! x AND (x OR y)         => x                 -- absorption (deterministic x, removable y)
//! x AND (NOT x OR y)     => x AND y           -- resolution (non-null, deterministic x)
//! (x OR y) AND (x OR z)  => x OR (y AND z)    -- factoring (deterministic, error-free x)
//! ```
//!
//! ## `CASE`
//!
//! ```sql
//! -- Dead arms (FALSE, NULL, and anything after TRUE):
//! CASE
//!   WHEN FALSE THEN x
//!   WHEN NULL THEN y
//!   WHEN TRUE THEN z
//!   WHEN w THEN k
//! END
//! -- => z
//!
//! -- Nested ELSE:
//! CASE
//!   WHEN a THEN x
//!   ELSE CASE
//!     WHEN b THEN y
//!   END
//! END
//! -- =>
//! CASE
//!   WHEN a THEN x
//!   WHEN b THEN y
//! END
//!
//! -- Nested THEN (error-free b):
//! CASE
//!   WHEN a THEN CASE
//!     WHEN b THEN x
//!   END
//! END
//! -- =>
//! CASE
//!   WHEN a AND b THEN x
//! END
//!
//! -- Adjacent equal results (error-free b):
//! CASE
//!   WHEN a THEN x
//!   WHEN b THEN x
//! END
//! -- =>
//! CASE
//!   WHEN a OR b THEN x
//! END
//!
//! -- Trailing arm matching ELSE (removable b):
//! CASE
//!   WHEN a THEN x
//!   WHEN b THEN y
//!   ELSE y
//! END
//! -- =>
//! CASE
//!   WHEN a THEN x
//!   ELSE y
//! END
//!
//! -- Boolean results:
//! CASE
//!   WHEN c THEN TRUE
//!   ELSE FALSE
//! END
//! -- => c                   (non-null c)
//! -- => COALESCE(c, FALSE)  (nullable c)
//! ```
//!
//! ## Operators and functions
//!
//! ```sql
//! -- Constant folding & null propagation:
//! NOT TRUE                     => FALSE
//! 1 < 2                        => TRUE
//! 'a' = 'b'                    => FALSE
//! 'a' COLLATE "C" < 'b'        => TRUE       -- explicit collation
//! NULL IS NULL                 => TRUE
//! NULL = x                     => NULL::bool -- removable operands
//!
//! -- Booleans & null tests:
//! NOT NOT x                    => x
//! x = TRUE                     => x
//! x = FALSE                    => NOT x
//! x IS NULL                    => FALSE      -- non-null, removable x
//! x IS NOT FALSE               => x          -- non-null x
//!
//! -- COALESCE:
//! COALESCE(NULL, y)            => y          -- removable NULL
//! COALESCE(x, NULL)            => x          -- removable NULL
//! COALESCE(x, x)               => x          -- deterministic x
//! COALESCE(x, y)               => x          -- non-null x
//!
//! -- Casts:
//! x::t                         => x          -- x already has type t
//! (NULL::s)::t                 => NULL::t
//! (x::text)::uuid              => x          -- x is uuid
//! (x::uuid)::text              => x          -- x is canonical uuid text
//!
//! -- JSON & concatenation:
//! to_jsonb(x)                  => x          -- x is jsonb
//! to_jsonb(x) #>> '{}'         => x          -- x is text
//! jsonb_typeof(to_jsonb(x))    => 'number'   -- non-null, removable integer
//! (x || y) || z                => x || y || z
//! x || (y || z)                => x || y || z -- text concatenation
//! ```
//!
//! A vacuous `WHERE TRUE` clause is also dropped from `SELECT` statements.
//!
//! # Types
//!
//! Postgres infers the type of bare parameters and `NULL` literals from their surrounding
//! expression. When a rewrite removes that context, it inserts an explicit cast (for example,
//! `$1 AND TRUE` becomes `$1::bool`). `CASE` branches and `COALESCE` arguments resolve to a single
//! common type, and any surviving branch is cast to that type if the branch that determined it was
//! eliminated.
//!
//! # Parameters
//!
//! Simplification can drop an operand along with the last reference to a parameter, leaving gaps in
//! the placeholder numbering. [`ParameterCompactor`] renumbers the surviving placeholders to
//! `$1..=$n` and returns [`RetainedParameters`] so the caller can filter its bound values with
//! [`RetainedParameters::retain`]. Keeping compaction separate means [`Simplifier`] never needs
//! to see or carry the bound values.

use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, Constant, Expression, ExpressionKind, ExpressionNullability,
    ExpressionType, Fold, Function, Operator, OperatorName, PostgresType, SelectStatement,
    SimpleSelect, Statement, TextFormat, TextLiteral, UnaryExpression, UnaryOperator,
    VariadicExpression, VariadicOperator, ast::expression::derive::concatenation_type, fold,
};

mod analysis;
mod case_when;
mod common_type;
mod comparison;
mod connective;
mod parameters;
mod parenthesize;
#[cfg(test)]
mod tests;

use self::{
    analysis::{
        is_deterministic, is_json_null_literal, is_removable, is_removable_null,
        requires_explicit_cast,
    },
    case_when::Case,
    common_type::CommonType,
    comparison::Comparison,
    connective::Connective,
};
pub use self::{
    parameters::{ParameterCompactor, RetainedParameters},
    parenthesize::Parenthesizer,
};

const fn text(value: &'static str) -> Constant {
    Constant::Text(TextLiteral::new(value).expect("should not contain NUL"))
}

/// Rewrites SQL [`Expression`]s into smaller equivalent forms.
///
/// See the [module documentation](self) for the rewrite rules and soundness conditions.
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

    /// Builds a simplified `AND` of `operands` without parenthesizing.
    ///
    /// Rewrites only top-level connectives. Returns `TRUE` when `operands` is empty.
    #[must_use]
    pub fn conjunction(operands: impl IntoIterator<Item = Expression>) -> Expression {
        Connective::And.reduce(operands)
    }

    /// Builds a simplified `OR` of `operands` without parenthesizing.
    ///
    /// Rewrites only top-level connectives. Returns `FALSE` when `operands` is empty.
    #[must_use]
    pub fn disjunction(operands: impl IntoIterator<Item = Expression>) -> Expression {
        Connective::Or.reduce(operands)
    }

    fn unary(op: UnaryOperator, expr: Expression) -> Expression {
        Expression::new(ExpressionKind::Unary(UnaryExpression {
            op,
            expr: Box::new(expr),
        }))
    }

    fn binary(op: BinaryOperator, left: Expression, right: Expression) -> Expression {
        Expression::new(ExpressionKind::Binary(BinaryExpression::new(
            op,
            Box::new(left),
            Box::new(right),
        )))
    }

    /// Simplifies redundant and round-trip casts.
    ///
    /// ```sql
    /// (NULL::s)::t     => NULL::t
    /// x::t             => x        -- when `x` already has type `t`
    /// (x::text)::uuid  => x        -- when `x` is `uuid`
    /// (x::uuid)::text  => x        -- when `x` is canonical UUID `text`
    /// ```
    ///
    /// Explicit casts on bare parameters and `NULL` literals are kept intact.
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
            // Postgres formats uuids canonically; only canonical uuid text round-trips.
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

    /// Ensures Postgres types `expression` as `bool`, adding `::bool` when needed.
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

    /// Simplifies boolean negation.
    ///
    /// ```sql
    /// NOT TRUE   => FALSE
    /// NOT FALSE  => TRUE
    /// NOT NULL   => NULL::bool  -- removable NULL
    /// NOT NOT x  => x           -- preserving `bool` type
    /// ```
    fn simplify_not(inner: Expression) -> Expression {
        let inner = inner.into_ungrouped();

        // NOT TRUE => FALSE
        if let Some(&Constant::Boolean(value)) = inner.as_constant() {
            return Constant::Boolean(!value).into();
        }

        // NOT NULL => NULL
        if is_removable_null(&inner) {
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

    /// Simplifies `IS NOT FALSE` predicates.
    ///
    /// ```sql
    /// TRUE IS NOT FALSE   => TRUE
    /// FALSE IS NOT FALSE  => FALSE
    /// NULL IS NOT FALSE   => TRUE   -- removable NULL
    /// x IS NOT FALSE      => x      -- non-null `bool`
    /// ```
    fn simplify_is_not_false(inner: Expression) -> Expression {
        // TRUE IS NOT FALSE => TRUE
        if let Some(&Constant::Boolean(value)) = inner.as_constant() {
            return Constant::Boolean(value).into();
        }

        // NULL IS NOT FALSE => TRUE
        if is_removable_null(&inner) {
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

    /// Simplifies unary operators, including `IS NULL`.
    ///
    /// ```sql
    /// NULL IS NULL  => TRUE   -- removable NULL
    /// x IS NULL     => FALSE  -- non-null, removable x
    /// ```
    fn simplify_unary(UnaryExpression { op, expr }: UnaryExpression) -> Expression {
        let inner = expr.into_ungrouped();

        match op {
            UnaryOperator::Not => Self::simplify_not(inner),
            // NULL IS NULL => TRUE
            UnaryOperator::IsNull if is_removable_null(&inner) => Constant::Boolean(true).into(),
            // x IS NULL => FALSE
            UnaryOperator::IsNull
                if inner.info.nullability == ExpressionNullability::NonNull
                    && is_removable(&inner) =>
            {
                Constant::Boolean(false).into()
            }
            UnaryOperator::IsNull => inner.is_null(),
            UnaryOperator::IsNotFalse => Self::simplify_is_not_false(inner),
            UnaryOperator::Negate | UnaryOperator::BitwiseNot => Self::unary(op, inner),
        }
    }

    /// Simplifies comparison operators on constants, `NULL`s, and booleans.
    ///
    /// ```sql
    /// NULL <op> x  => NULL::bool  -- removable operands
    /// x = TRUE     => x           -- bool x
    /// x = FALSE    => NOT x       -- bool x
    /// x != TRUE    => NOT x       -- bool x
    /// x != FALSE   => x           -- bool x
    /// ```
    fn simplify_binary(
        BinaryExpression {
            op,
            left,
            right,
            operator: _,
        }: BinaryExpression,
    ) -> Expression {
        let (left, right) = (left.into_ungrouped(), right.into_ungrouped());

        let Some(comparison) = Comparison::from_operator(op) else {
            return Self::binary(op, left, right);
        };

        // NULL = x => NULL
        if (is_removable_null(&left) && is_removable(&right))
            || (is_removable_null(&right) && is_removable(&left))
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

    /// Simplifies `COALESCE` while preserving the resolved common type.
    ///
    /// ```sql
    /// COALESCE(NULL, y)           => y               -- removable NULL
    /// COALESCE(x, y)              => x               -- non-null x
    /// COALESCE(x, NULL)           => x               -- removable NULL
    /// COALESCE(x, x)              => x               -- deterministic x
    /// COALESCE(COALESCE(x, y), z) => COALESCE(x, y)  -- non-null y or deterministic y = z
    /// ```
    fn simplify_coalesce(primary: Expression, fallback: Expression) -> Expression {
        let (primary, fallback) = (primary.into_ungrouped(), fallback.into_ungrouped());
        let common_type = CommonType::of([&primary, &fallback]);

        // COALESCE(NULL, y) => y
        if is_removable_null(&primary) {
            return common_type.coerce(fallback);
        }

        // COALESCE(x, y) => x, for a non-null x
        // COALESCE(x, NULL) => x
        // COALESCE(x, x) => x
        if primary.info.nullability == ExpressionNullability::NonNull
            || is_removable_null(&fallback)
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

    /// Simplifies `to_jsonb` on `jsonb` and `NULL` inputs.
    ///
    /// ```sql
    /// to_jsonb(x)    => x            -- x is already jsonb
    /// to_jsonb(NULL) => NULL::jsonb
    /// ```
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

    /// Simplifies `(<inner>) #>> '{}'::text[]` on null literals and `to_jsonb` inputs.
    ///
    /// ```sql
    /// NULL #>> '{}'          => NULL::text
    /// 'null'::jsonb #>> '{}' => NULL::text
    /// to_jsonb(x) #>> '{}'   => x           -- x is text
    /// to_jsonb(x) #>> '{}'   => x::text     -- x is uuid
    /// ```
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

    /// Simplifies `jsonb_typeof` on literals and known `to_jsonb` inputs.
    ///
    /// ```sql
    /// jsonb_typeof('null'::jsonb) => 'null'
    /// jsonb_typeof(NULL)          => NULL::text
    /// jsonb_typeof(to_jsonb(x))   => 'boolean' | 'number' | 'string' -- non-null, removable
    /// ```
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
            && is_removable(argument)
        {
            // skip `float8` and `numeric`: `to_jsonb` turns `NaN` into the JSON string `"NaN"`.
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

    /// Reports whether `<left> || (<nested>)` and `<left> || <nested>` yield the same value.
    ///
    /// Postgres parses the flattened form as `(<left> || <nested[0]>) || ...`. Regrouping is safe
    /// only when every `||` in both forms is text concatenation, which is associative. `jsonb` and
    /// array concatenation are not.
    fn is_associative_concatenation(left: &[Expression], nested: &[Expression]) -> bool {
        // we have no way to determine the associativity of an operator, so we hard-code the ones
        // that conservatively are correct.

        // `pg_proc.proname` of the `||` overloads that concatenate the text of both operands.
        const fn is_text_concatenation(operator: Option<&Operator>) -> bool {
            matches!(
                operator,
                Some(Operator {
                    function: "textcat" | "textanycat" | "anytextcat",
                    ..
                })
            )
        }

        fn types(operands: &[Expression]) -> impl Iterator<Item = &ExpressionType> {
            operands.iter().map(|operand| &operand.info.r#type)
        }

        let left_type = concatenation_type(left);
        let nested_type = concatenation_type(nested);

        let grouped = ExpressionType::resolve_concatenation(types(nested)).chain([
            ExpressionType::resolve_operator(OperatorName::Concatenate, &left_type, &nested_type),
        ]);
        let flattened = ExpressionType::resolve_concatenation(
            core::iter::once(&left_type).chain(types(nested)),
        );

        grouped.chain(flattened).all(is_text_concatenation)
    }

    /// Flattens nested `||` concatenation expressions.
    ///
    /// ```sql
    /// (x || y) || z => x || y || z
    /// x || (y || z) => x || y || z -- text concatenation
    /// ```
    fn simplify_concatenate(operands: Vec<Expression>) -> Expression {
        let mut flattened: Vec<Expression> = Vec::with_capacity(operands.len());

        for operand in operands {
            match operand.into_ungrouped() {
                // (x || y) || z => x || y || z
                // x || (y || z) => x || y || z
                Expression {
                    kind:
                        ExpressionKind::Variadic(VariadicExpression {
                            op: VariadicOperator::Concatenate,
                            exprs,
                        }),
                    ..
                } if flattened.is_empty()
                    || Self::is_associative_concatenation(&flattened, &exprs) =>
                {
                    flattened.extend(exprs);
                }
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

    fn simplify_variadic(VariadicExpression { op, exprs }: VariadicExpression) -> Expression {
        match op {
            VariadicOperator::And => Connective::And.reduce(exprs),
            VariadicOperator::Or => Connective::Or.reduce(exprs),
            VariadicOperator::Concatenate => Self::simplify_concatenate(exprs),
        }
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
}

impl Fold for Simplifier {
    type Output<T> = Result<T, !>;
    type Residual = Result<!, !>;

    fn fold_simple_select(&mut self, select: SimpleSelect) -> Result<SimpleSelect, !> {
        let Ok(mut select) = fold::walk_simple_select(self, select);

        // drop a vacuous `WHERE TRUE` clause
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

        // simplification preserves nullability, while `derive` is deliberately conservative
        simplified.info.nullability = simplified.info.nullability.meet(stated);

        Ok(simplified)
    }
}
