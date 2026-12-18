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
//!   evaluated operand only when it is removable. An operand that is never evaluated (such as a
//!   dead `CASE` arm) is dropped unless it holds the last such function of the expression, or an
//!   aggregate over a column, which can be the only aggregate of an enclosing query.
//! - **Deterministic**: repeated evaluation within the same row always produces the same value.
//!   Rewrites merge duplicate occurrences only when the operand is deterministic.
//! - **Non-null**: [`ExpressionNullability::NonNull`] holds. Complement rewrites such as `x AND NOT
//!   x` → `FALSE` require a non-null operand because `NULL AND NOT NULL` evaluates to `NULL`.
//!
//! [`ExpressionInfo`] tracks all four for every expression. An error-free operand is
//! [`ExpressionFallibility::Infallible`], a deterministic operand is not
//! [`ExpressionVolatility::Volatile`], and [`ExpressionInfo::is_removable`] holds for a removable
//! one.
//!
//! [`ExpressionInfo`]: crate::store::postgres::query::ExpressionInfo
//! [`ExpressionInfo::is_removable`]: crate::store::postgres::query::ExpressionInfo::is_removable
//! [`ExpressionFallibility::Infallible`]: crate::store::postgres::query::ExpressionFallibility::Infallible
//!
//! # Modes
//!
//! [`SimplifierMode::Strict`] applies the conditions above as stated.
//!
//! [`SimplifierMode::Aggressive`] is for a caller that does not observe which rows raise an error
//! and that builds every branch of a `CASE` or `COALESCE` with one type. It relaxes two
//! conditions:
//!
//! - A **removable** operand need not be error-free. Dropping it can drop an error the original
//!   raises.
//! - The typed branches of an undetermined common type (see [Types]) are taken to share that type.
//!   A typed branch is eliminated whenever another typed branch survives.
//!
//! An operand evaluated on a row where the original skips it must be error-free in both modes.
//!
//! [Types]: #types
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
//! -- JSON:
//! to_jsonb(x)                  => x          -- x is jsonb
//! to_jsonb(x) #>> '{}'         => x          -- x is text
//! jsonb_typeof(to_jsonb(x))    => 'number'   -- non-null, removable integer
//! ```
//!
//! A vacuous `WHERE TRUE` clause is also dropped from `SELECT` statements.
//!
//! Postgres names an output column without an alias after its expression (such as `coalesce` or
//! `case`), and a rewrite of that expression can change the name. An `ORDER BY` or `DISTINCT ON`
//! key that refers to the column by that name then refers to another column, or to none.
//!
//! # Types
//!
//! Postgres infers the type of `NULL` literals from their surrounding expression. When a rewrite
//! removes that context, it inserts an explicit cast (for example, `NULL AND TRUE` becomes
//! `NULL::bool`). `CASE` branches and `COALESCE` arguments resolve to a single common type, and any
//! surviving branch is cast to that type if the branch that determined it was eliminated. A branch
//! of [`ExpressionType::Unknown`] leaves the common type undetermined, and a typed branch is then
//! eliminated only if a surviving branch has its type.
//!
//! Every rewrite also preserves the expression's [`ExpressionCollation`] for any enclosing operator
//! or function. An explicit `COLLATE` clause on an eliminated branch is restated on a surviving
//! collatable branch. Implicit collations from columns or subqueries cannot be restated in SQL, and
//! any branch that contributes one is kept.
//!
//! # Parameters
//!
//! Simplification can drop an operand along with the last reference to a parameter, leaving gaps in
//! the placeholder numbering. [`ParameterCompactor`] renumbers the surviving placeholders to
//! `$1..=$n` and returns [`RetainedParameters`] so the caller can filter its bound values with
//! [`RetainedParameters::retain`]. Keeping compaction separate means [`Simplifier`] never needs
//! to see or carry the bound values.

use crate::store::postgres::query::{
    BinaryExpression, BinaryOperator, ColumnReference, Constant, Expression, ExpressionCardinality,
    ExpressionCollation, ExpressionKind, ExpressionNullability, ExpressionReferences,
    ExpressionType, ExpressionVolatility, Fold, Function, PostgresType, QuantifiedExpression,
    QuantifiedOperand, SelectQuantifier, SelectStatement, SimpleSelect, SortBy, Statement,
    TextFormat, TextLiteral, UnaryExpression, UnaryOperator, VariadicExpression, VariadicOperator,
    fold,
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
        is_column_aggregate, is_computed_unselected, is_json_null_literal, keeps_collation,
        keeps_column_aggregates, keeps_column_references,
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

/// What a caller requires every [`Simplifier`] rewrite to preserve.
///
/// See the [module documentation](self#modes) for the conditions each mode sets.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum SimplifierMode {
    /// Preserves the value, type, and errors of every expression.
    Strict,
    /// Preserves the value of every expression on the rows where it raises no error.
    ///
    /// A rewrite may drop an error the original raises and assumes the branches of a `CASE` or
    /// `COALESCE` share one type.
    Aggressive,
}

/// Rewrites SQL [`Expression`]s into smaller equivalent forms.
///
/// See the [module documentation](self) for the rewrite rules and soundness conditions.
#[derive(Debug, Copy, Clone)]
pub struct Simplifier {
    mode: SimplifierMode,
}

impl Simplifier {
    /// Creates a [`Simplifier`] running in `mode`.
    #[must_use]
    pub const fn new(mode: SimplifierMode) -> Self {
        Self { mode }
    }

    /// [`SimplifierMode`] configured for this simplifier.
    #[must_use]
    pub const fn mode(self) -> SimplifierMode {
        self.mode
    }

    /// Simplifies and parenthesizes every expression in `statement`.
    #[must_use]
    pub fn simplify_statement(mut self, statement: Statement) -> Statement {
        let Ok(simplified) = self.fold_statement(statement);

        Parenthesizer::parenthesize_statement(simplified)
    }

    /// Simplifies and parenthesizes every expression in `statement`.
    #[must_use]
    pub fn simplify_select_statement(mut self, statement: SelectStatement) -> SelectStatement {
        let Ok(simplified) = self.fold_select_statement(statement);

        Parenthesizer::parenthesize_select_statement(simplified)
    }

    /// Simplifies and parenthesizes `expression`.
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::{
    ///     Aliased, Constant, Expression, Simplifier, SimplifierMode, Table, Transpile as _,
    ///     table::EntityEditions,
    /// };
    ///
    /// let archived = Aliased::table(Table::EntityEditions).column(&EntityEditions::Archived);
    /// let expression = Expression::case_when(
    ///     [(archived, Constant::Boolean(true).into())],
    ///     Some(Constant::Boolean(false).into()),
    /// );
    ///
    /// assert_eq!(
    ///     Simplifier::new(SimplifierMode::Strict)
    ///         .simplify_expression(expression)
    ///         .transpile_to_string(),
    ///     r#""entity_editions"."archived""#
    /// );
    /// ```
    #[must_use]
    pub fn simplify_expression(mut self, expression: Expression) -> Expression {
        let Ok(simplified) = self.fold_expression(expression);

        Parenthesizer::parenthesize_expression(simplified)
    }

    /// Simplifies `expression` without parenthesizing.
    ///
    /// The result has its [`ExpressionKind::Grouped`] wrappers stripped. Run [`Parenthesizer`] over
    /// the expression that embeds it before transpiling.
    #[must_use]
    pub fn rewrite_expression(mut self, expression: Expression) -> Expression {
        let Ok(simplified) = self.fold_expression(expression);

        simplified
    }

    /// Builds a simplified `AND` of `operands` without parenthesizing.
    ///
    /// Rewrites only top-level connectives. Returns `TRUE` when `operands` is empty.
    #[must_use]
    pub fn conjunction(self, operands: impl IntoIterator<Item = Expression>) -> Expression {
        Connective::And.reduce(self, operands)
    }

    /// Builds a simplified `OR` of `operands` without parenthesizing.
    ///
    /// Rewrites only top-level connectives. Returns `FALSE` when `operands` is empty.
    #[must_use]
    pub fn disjunction(self, operands: impl IntoIterator<Item = Expression>) -> Expression {
        Connective::Or.reduce(self, operands)
    }

    /// Reports whether a rewrite may drop `expression` where the original evaluates it.
    pub(super) const fn is_removable(self, expression: &Expression) -> bool {
        match self.mode {
            SimplifierMode::Strict => expression.info.is_removable(),
            SimplifierMode::Aggressive => !is_computed_unselected(expression),
        }
    }

    /// Reports whether `expression` is removable and evaluates to `NULL` on every row.
    fn is_removable_null(self, expression: &Expression) -> bool {
        expression.is_null_constant()
            || (expression.info.nullability == ExpressionNullability::Null
                && self.is_removable(expression))
    }

    /// Reports whether `kept` still resolves an undetermined common type without `dropped`.
    pub(super) fn resolves<'branch>(
        self,
        kept: impl IntoIterator<Item = &'branch Expression, IntoIter: Clone>,
        dropped: impl IntoIterator<Item = &'branch Expression>,
    ) -> bool {
        match self.mode {
            SimplifierMode::Strict => CommonType::resolves(kept, dropped),
            SimplifierMode::Aggressive => CommonType::retains(kept, dropped),
        }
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
    /// Explicit casts on `NULL` literals are kept intact.
    fn simplify_cast(inner: Expression, target: PostgresType) -> Expression {
        let inner = inner.into_ungrouped();

        // (NULL::s)::t => NULL::t
        if inner.is_null_constant() {
            return Expression::from(Constant::Null).cast(target);
        }

        // x::t => x
        if inner.info.r#type.is_postgres_type(&target) {
            return inner;
        }

        let round_trips = if let ExpressionKind::Cast(nested, through) = &inner.kind {
            let nested = nested.ungrouped();

            // (x::text)::uuid => x
            let is_uuid_through_text = matches!(
                (&nested.info.r#type, through, &target),
                (ExpressionType::Uuid, PostgresType::Text, PostgresType::Uuid)
            );

            // (x::uuid)::text => x
            // Postgres formats uuids canonically, and only canonical uuid text round-trips. `x`'s
            // collation doesn't survive the `uuid` cast (the result always gets the default
            // collation).
            let is_text_through_uuid = matches!(
                (&nested.info.r#type, through, &target),
                (
                    ExpressionType::Text {
                        format: Some(TextFormat::Uuid),
                    },
                    PostgresType::Uuid,
                    PostgresType::Text
                )
            ) && nested.info.collation == ExpressionCollation::Default;

            is_uuid_through_text || is_text_through_uuid
        } else {
            false
        };

        if round_trips && let ExpressionKind::Cast(nested, _) = inner.kind {
            return nested.into_ungrouped();
        }

        inner.cast(target)
    }

    /// Ensures Postgres types `expression` as `bool`, adding `::bool` when needed.
    fn ensure_bool(expression: Expression) -> Expression {
        let expression = expression.into_ungrouped();

        if expression.info.r#type.is_bool() {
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
    pub(super) fn simplify_not(self, inner: Expression) -> Expression {
        let inner = inner.into_ungrouped();

        // NOT TRUE => FALSE
        if let Some(&Constant::Boolean(value)) = inner.as_constant() {
            return Constant::Boolean(!value).into();
        }

        // NOT NULL => NULL
        if self.is_removable_null(&inner) {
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
    fn simplify_is_not_false(self, inner: Expression) -> Expression {
        // TRUE IS NOT FALSE => TRUE
        if let Some(&Constant::Boolean(value)) = inner.as_constant() {
            return Constant::Boolean(value).into();
        }

        // NULL IS NOT FALSE => TRUE
        if self.is_removable_null(&inner) {
            return Constant::Boolean(true).into();
        }

        // x IS NOT FALSE => x
        if inner.info.nullability == ExpressionNullability::NonNull && inner.info.r#type.is_bool() {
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
    fn simplify_unary(self, UnaryExpression { op, expr }: UnaryExpression) -> Expression {
        let inner = expr.into_ungrouped();

        match op {
            UnaryOperator::Not => self.simplify_not(inner),
            // NULL IS NULL => TRUE
            UnaryOperator::IsNull if self.is_removable_null(&inner) => {
                Constant::Boolean(true).into()
            }
            // x IS NULL => FALSE
            UnaryOperator::IsNull
                if inner.info.nullability == ExpressionNullability::NonNull
                    && self.is_removable(&inner) =>
            {
                Constant::Boolean(false).into()
            }
            UnaryOperator::IsNull => inner.is_null(),
            UnaryOperator::IsNotFalse => self.simplify_is_not_false(inner),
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
        self,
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
        if (self.is_removable_null(&left) && self.is_removable(&right))
            || (self.is_removable_null(&right) && self.is_removable(&left))
        {
            return Expression::from(Constant::Null).cast(PostgresType::Bool);
        }

        if let Some(result) = comparison.evaluate(&left, &right) {
            return Constant::Boolean(result).into();
        }

        // x = TRUE => x
        // x = FALSE => NOT x
        if matches!(comparison, Comparison::Equal | Comparison::NotEqual) {
            let fold_bool = |value: bool, operand: Expression| {
                if value == comparison.is_eq() {
                    Self::ensure_bool(operand)
                } else {
                    self.simplify_not(operand)
                }
            };

            if let Some(&Constant::Boolean(value)) = right.as_constant()
                && left.info.r#type.is_bool()
            {
                return fold_bool(value, left);
            }

            if let Some(&Constant::Boolean(value)) = left.as_constant()
                && right.info.r#type.is_bool()
            {
                return fold_bool(value, right);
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
    pub(super) fn simplify_coalesce(self, primary: Expression, fallback: Expression) -> Expression {
        let (primary, fallback) = (primary.into_ungrouped(), fallback.into_ungrouped());
        let common_type = CommonType::of([&primary, &fallback]);
        // no cast restores an undetermined common type; the kept argument must resolve it.
        let keeps_type = |kept: &Expression, dropped: &Expression| {
            !common_type.is_undetermined()
                || (common_type.restates(dropped) && self.resolves([kept], [dropped]))
        };

        // COALESCE(NULL, y) => y
        if self.is_removable_null(&primary) && keeps_type(&fallback, &primary) {
            return common_type.coerce(fallback, self.mode);
        }

        // Postgres prunes the fallback of a non-null constant itself. behind any other non-null
        // `x`, an aggregate in the fallback is still computed.
        let skips_fallback = primary.info.nullability == ExpressionNullability::NonNull
            && (primary.as_constant().is_some() || !is_computed_unselected(&fallback));

        // COALESCE(x, y) => x, for a non-null x
        // COALESCE(x, NULL) => x
        // COALESCE(x, x) => x
        if (skips_fallback
            || self.is_removable_null(&fallback)
            || (primary == fallback && primary.info.volatility != ExpressionVolatility::Volatile))
            && keeps_type(&primary, &fallback)
        {
            return common_type.coerce(primary, self.mode);
        }

        // COALESCE(COALESCE(x, y), z) => COALESCE(x, y), for a non-null y
        // COALESCE(COALESCE(x, y), y) => COALESCE(x, y)
        let collapses_nested = matches!(
            &primary.kind,
            ExpressionKind::Function(Function::Coalesce(_, inner_fallback))
                if (inner_fallback.info.nullability == ExpressionNullability::NonNull
                    && !is_computed_unselected(&fallback))
                    || (**inner_fallback == fallback
                        && inner_fallback.info.volatility != ExpressionVolatility::Volatile)
        ) && keeps_type(&primary, &fallback);

        if collapses_nested
            && let ExpressionKind::Function(Function::Coalesce(inner_primary, inner_fallback)) =
                primary.kind
        {
            let inner = self.simplify_coalesce(*inner_primary, *inner_fallback);

            return common_type.coerce(inner, self.mode);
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
        if inner.info.r#type.is_jsonb() {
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

        let (is_text, is_uuid) =
            if let ExpressionKind::Function(Function::ToJson(argument)) = &inner.kind {
                let argument = argument.ungrouped();

                (
                    // to_jsonb(x) #>> '{}' => x
                    // `x`'s collation doesn't survive `jsonb` (the extracted text gets the default
                    // collation).
                    matches!(argument.info.r#type, ExpressionType::Text { .. })
                        && argument.info.collation == ExpressionCollation::Default,
                    // to_jsonb(x) #>> '{}' => x::text
                    argument.info.r#type == ExpressionType::Uuid,
                )
            } else {
                (false, false)
            };

        if (is_text || is_uuid)
            && let ExpressionKind::Function(Function::ToJson(argument)) = inner.kind
        {
            let argument = argument.into_ungrouped();

            return if is_uuid {
                Self::simplify_cast(argument, PostgresType::Text)
            } else {
                argument
            };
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
    fn simplify_json_typeof(self, inner: Expression) -> Expression {
        const NULL: Constant = Constant::Text(TextLiteral::new("null").unwrap());
        const BOOLEAN: Constant = Constant::Text(TextLiteral::new("boolean").unwrap());
        const NUMBER: Constant = Constant::Text(TextLiteral::new("number").unwrap());
        const STRING: Constant = Constant::Text(TextLiteral::new("string").unwrap());

        // jsonb_typeof('null'::jsonb) => 'null'
        if is_json_null_literal(&inner) {
            return NULL.into();
        }

        // jsonb_typeof(NULL) => NULL::text
        if inner.is_null_constant() {
            return Expression::from(Constant::Null).cast(PostgresType::Text);
        }

        if let ExpressionKind::Function(Function::ToJson(argument)) = &inner.kind
            && argument.info.nullability == ExpressionNullability::NonNull
            && self.is_removable(argument)
        {
            // skip `float8` and `numeric`: `to_jsonb` turns `NaN` into the JSON string `"NaN"`.
            let name = match argument.info.r#type {
                ExpressionType::Bool => Some(BOOLEAN),
                ExpressionType::Int4 | ExpressionType::Int8 => Some(NUMBER),
                ExpressionType::Text { .. } | ExpressionType::Uuid => Some(STRING),
                _ => None,
            };

            // jsonb_typeof(to_jsonb(x)) => 'number'
            if let Some(name) = name {
                return name.into();
            }
        }

        inner.json_typeof()
    }

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "every other function is left as it is"
    )]
    fn simplify_function(self, function: Function) -> Expression {
        match function {
            Function::ToJson(inner) => Self::simplify_to_json(inner.into_ungrouped()),
            Function::JsonExtractText(inner) => {
                Self::simplify_json_extract_text(inner.into_ungrouped())
            }
            Function::JsonTypeof(inner) => self.simplify_json_typeof(inner.into_ungrouped()),
            Function::Coalesce(primary, fallback) => self.simplify_coalesce(*primary, *fallback),
            function => function.into(),
        }
    }

    fn simplify_variadic(self, VariadicExpression { op, exprs }: VariadicExpression) -> Expression {
        match op {
            VariadicOperator::And => Connective::And.reduce(self, exprs),
            VariadicOperator::Or => Connective::Or.reduce(self, exprs),
        }
    }

    /// Reports whether [`Self::simplify_node`] has a rewrite for `kind`.
    const fn has_rewrite(kind: &ExpressionKind) -> bool {
        match kind {
            ExpressionKind::Grouped(_)
            | ExpressionKind::Cast(..)
            | ExpressionKind::Function(_)
            | ExpressionKind::Unary(_)
            | ExpressionKind::Binary(_)
            | ExpressionKind::Variadic(_)
            | ExpressionKind::CaseWhen { .. } => true,
            ExpressionKind::ColumnReference(_)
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
            | ExpressionKind::Quantified(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..) => false,
        }
    }

    fn simplify_node(self, Expression { kind, info }: Expression) -> Expression {
        match kind {
            ExpressionKind::Grouped(inner) => inner.into_ungrouped(),
            ExpressionKind::Cast(inner, target) => Self::simplify_cast(*inner, target),
            ExpressionKind::Function(function) => self.simplify_function(function),
            ExpressionKind::Unary(unary) => self.simplify_unary(unary),
            ExpressionKind::Binary(binary) => self.simplify_binary(binary),
            ExpressionKind::Variadic(variadic) => self.simplify_variadic(variadic),
            ExpressionKind::CaseWhen {
                conditions,
                else_result,
            } => Case::new(self, conditions, else_result.map(|boxed| *boxed))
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
            | ExpressionKind::Quantified(_)
            | ExpressionKind::StartsWith(..)
            | ExpressionKind::EndsWith(..)
            | ExpressionKind::ContainsSegment(..)) => Expression { kind, info },
        }
    }

    // `ORDER BY` and `DISTINCT ON` look up a bare column name among the output columns first, and
    // read every other key over the input columns. a key that collapses to a bare name would bind
    // to an output column of that name.
    // - https://www.postgresql.org/docs/current/sql-select.html#SQL-ORDERBY
    fn fold_key(&mut self, key: Expression) -> Expression {
        let is_name = |key: &Expression| {
            matches!(
                key.ungrouped().kind,
                ExpressionKind::ColumnReference(ColumnReference {
                    correlation: None,
                    ..
                })
            )
        };

        let written = (key.info.references == ExpressionReferences::Column
            && !matches!(key.ungrouped().kind, ExpressionKind::ColumnReference(_)))
        .then(|| key.clone());
        let Ok(folded) = self.fold_expression(key);

        match written {
            Some(written) if is_name(&folded) => written,
            Some(_) | None => folded,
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

    fn fold_select_quantifier(
        &mut self,
        quantifier: SelectQuantifier,
    ) -> Result<SelectQuantifier, !> {
        Ok(match quantifier {
            SelectQuantifier::All => SelectQuantifier::All,
            SelectQuantifier::Distinct => SelectQuantifier::Distinct,
            SelectQuantifier::DistinctOn(keys) => {
                SelectQuantifier::DistinctOn(keys.map(|key| self.fold_key(key)))
            }
        })
    }

    fn fold_sort_by(
        &mut self,
        SortBy {
            expression,
            direction,
            nulls,
        }: SortBy,
    ) -> Result<SortBy, !> {
        Ok(SortBy {
            expression: self.fold_key(expression),
            direction,
            nulls,
        })
    }

    fn fold_quantified_expression(
        &mut self,
        quantified: QuantifiedExpression,
    ) -> Result<QuantifiedExpression, !> {
        let is_row_constructor =
            |operand: &Expression| matches!(operand.ungrouped().kind, ExpressionKind::Row(_));

        // Postgres compares a row constructor on the left of a subquery field by field with the
        // output columns, and any other row-valued operand as one composite value with the single
        // output column. an operand that collapses to a bare row constructor would change from the
        // second into the first.
        // - https://www.postgresql.org/docs/current/functions-subquery.html#FUNCTIONS-SUBQUERY-ANY-SOME
        let composite = (matches!(quantified.right, QuantifiedOperand::Subquery(_))
            && !is_row_constructor(&quantified.left))
        .then(|| quantified.left.clone());

        let Ok(mut walked) = fold::walk_quantified_expression(self, quantified);

        if let Some(original) = composite
            && is_row_constructor(&walked.left)
        {
            walked.left = original;
        }

        Ok(walked)
    }

    fn fold_expression(&mut self, expression: Expression) -> Result<Expression, !> {
        let stated = expression.info.nullability;
        let cardinality = expression.info.cardinality;

        // an aggregate belongs to the innermost query among the columns in its arguments, and
        // to the query it is written in without any. columns are not resolved to their query, and
        // a rewrite that removes one from an argument can move the aggregate to another query.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
        let aggregate = is_column_aggregate(&expression).then(|| expression.clone());
        let Ok(walked) = fold::walk_expression(self, expression);

        if let Some(original) = aggregate
            && !keeps_column_references(&original, &walked)
        {
            return Ok(original);
        }

        // a dead `CASE` arm or `COALESCE` argument isn't evaluated, but an aggregate inside it
        // still makes its query an aggregate query. an aggregate over a column may be the only one
        // belonging to an enclosing query, regardless of what other aggregates stay.
        // - https://www.postgresql.org/docs/current/sql-expressions.html#SYNTAX-AGGREGATES
        let checks_aggregates = walked.info.cardinality != ExpressionCardinality::Unaffected
            && matches!(
                walked.kind,
                ExpressionKind::CaseWhen { .. } | ExpressionKind::Function(Function::Coalesce(..))
            );

        // an enclosing operator or function still expects the original collation. an expression
        // without a collation has a type that is not collatable, and a rewrite keeps that type.
        // - https://www.postgresql.org/docs/current/collation.html#COLLATION-CONCEPTS
        let collation = walked.info.collation;
        let checks_collation =
            collation != ExpressionCollation::None && Self::has_rewrite(&walked.kind);

        let original = (checks_aggregates || checks_collation).then(|| walked.clone());
        let mut simplified = self.simplify_node(walked);

        // a rewrite can lose the expression's known type (for example `COALESCE(c, FALSE)` for an
        // untyped column `c`), leaving its collation unknown.
        debug_assert!(
            collation != ExpressionCollation::None
                || matches!(
                    simplified.info.collation,
                    ExpressionCollation::None | ExpressionCollation::Unknown
                ),
            "a rewrite should not give a collation to an expression that has none"
        );

        if let Some(original) = original {
            let drops_aggregate = checks_aggregates
                && (simplified.info.cardinality.join(cardinality) != simplified.info.cardinality
                    || !keeps_column_aggregates(&original, &simplified));

            // in `Aggressive` mode, an unknown-typed expression rewritten to a non-collatable type
            // is assumed to have that type (and no collation).
            let shares_type = self.mode == SimplifierMode::Aggressive
                && original.info.r#type == ExpressionType::Unknown
                && simplified.info.r#type.has_postgres_type()
                && !simplified.info.r#type.is_collatable();
            let changes_collation =
                checks_collation && !shares_type && !keeps_collation(&original, &simplified);

            if drops_aggregate || changes_collation {
                simplified = original;
            }
        }

        // simplification preserves nullability, while `derive` is deliberately conservative
        simplified.info.nullability = simplified.info.nullability.meet(stated);

        Ok(simplified)
    }
}
