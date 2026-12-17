use super::{Simplifier, analysis::are_complementary};
use crate::store::postgres::query::{
    Constant, Expression, ExpressionFallibility, ExpressionKind, ExpressionNullability,
    ExpressionVolatility, PostgresType, VariadicExpression, VariadicOperator,
};

/// Boolean connective under Postgres three-valued logic.
///
/// Every `AND` rewrite mirrors an `OR` rewrite by swapping identity, annihilator, and
/// [`Self::dual`]. Comments below illustrate each rule using `AND`.
#[derive(Copy, Clone)]
pub(super) enum Connective {
    And,
    Or,
}

impl Connective {
    /// Dual connective (`AND` ↔ `OR`).
    const fn dual(self) -> Self {
        match self {
            Self::And => Self::Or,
            Self::Or => Self::And,
        }
    }

    const fn operator(self) -> VariadicOperator {
        match self {
            Self::And => VariadicOperator::And,
            Self::Or => VariadicOperator::Or,
        }
    }

    /// Identity constant (`TRUE` for `AND`, `FALSE` for `OR`).
    const fn identity(self) -> bool {
        matches!(self, Self::And)
    }

    /// Annihilator constant (`FALSE` for `AND`, `TRUE` for `OR`).
    const fn annihilator(self) -> bool {
        !self.identity()
    }

    fn build(self, terms: Vec<Expression>) -> Expression {
        match self {
            Self::And => Expression::all(terms),
            Self::Or => Expression::any(terms),
        }
    }

    /// Child operands when `expression` uses this connective.
    fn operands(self, expression: &Expression) -> Option<&[Expression]> {
        if let &ExpressionKind::Variadic(VariadicExpression { op, ref exprs }) = &expression.kind
            && op == self.operator()
        {
            Some(exprs)
        } else {
            None
        }
    }

    /// Child operands when `expression` uses this connective, consuming `expression`.
    #[must_use]
    fn into_operands(self, expression: Expression) -> Option<Vec<Expression>> {
        if let ExpressionKind::Variadic(VariadicExpression { op, exprs }) = expression.kind
            && op == self.operator()
        {
            Some(exprs)
        } else {
            None
        }
    }

    /// Reports whether `leaf` contributes a new term to `terms`.
    ///
    /// Drops the identity constant and deterministic duplicates already present in `terms`.
    fn admits(self, terms: &[Expression], leaf: &Expression) -> bool {
        leaf.as_constant() != Some(&Constant::Boolean(self.identity()))
            && (leaf.info.volatility == ExpressionVolatility::Volatile || !terms.contains(leaf))
    }

    /// Flattens nested applications of this connective and appends admitted leaves to `terms`.
    fn flatten_into(self, operand: Expression, terms: &mut Vec<Expression>) {
        match operand.into_ungrouped() {
            Expression {
                kind: ExpressionKind::Variadic(VariadicExpression { op, exprs }),
                ..
            } if op == self.operator() => {
                for nested in exprs {
                    self.flatten_into(nested, terms);
                }
            }
            leaf => {
                if self.admits(terms, &leaf) {
                    terms.push(leaf);
                }
            }
        }
    }

    /// Flattens `replacement` and inserts admitted leaves into `terms` at `cursor`.
    fn splice_at(self, terms: &mut Vec<Expression>, cursor: &mut usize, replacement: Expression) {
        match replacement.into_ungrouped() {
            Expression {
                kind: ExpressionKind::Variadic(VariadicExpression { op, exprs }),
                ..
            } if op == self.operator() => {
                for nested in exprs {
                    self.splice_at(terms, cursor, nested);
                }
            }
            leaf => {
                if self.admits(terms, &leaf) {
                    terms.insert(*cursor, leaf);
                    *cursor += 1;
                }
            }
        }
    }

    /// Inserts the operands of `replacement` into `terms` at `position`.
    fn splice(self, terms: &mut Vec<Expression>, position: usize, replacement: Expression) {
        let mut cursor = position.min(terms.len());
        self.splice_at(terms, &mut cursor, replacement);
    }

    /// Reports whether `terms` holds a non-null term and its complement.
    fn has_complement(terms: &[Expression]) -> bool {
        terms.iter().enumerate().any(|(index, term)| {
            term.info.nullability == ExpressionNullability::NonNull
                && term.info.volatility != ExpressionVolatility::Volatile
                && terms
                    .iter()
                    .skip(index + 1)
                    .any(|later| are_complementary(term, later))
        })
    }

    /// Finds a term made redundant by another term (absorption).
    ///
    /// ```sql
    /// x AND (x OR y) => x
    /// ```
    ///
    /// The kept operands must be deterministic, and every dropped operand must be removable.
    fn absorbed(self, simplifier: Simplifier, terms: &[Expression]) -> Option<usize> {
        let dual = self.dual();

        for (absorber_index, absorber) in terms.iter().enumerate() {
            let absorber_operands = dual
                .operands(absorber)
                .unwrap_or_else(|| core::slice::from_ref(absorber));

            if absorber_operands
                .iter()
                .any(|operand| operand.info.volatility == ExpressionVolatility::Volatile)
            {
                continue;
            }

            for (index, term) in terms.iter().enumerate() {
                if index != absorber_index
                    && let Some(operands) = dual.operands(term)
                    && absorber_operands
                        .iter()
                        .all(|operand| operands.contains(operand))
                    && operands.iter().all(|operand| {
                        absorber_operands.contains(operand) || simplifier.is_removable(operand)
                    })
                {
                    return Some(index);
                }
            }
        }

        None
    }

    /// Finds a unit term and a dual term containing its complement.
    ///
    /// ```sql
    /// x AND (NOT x OR y) => x AND y
    /// ```
    ///
    /// `x` must be non-null and deterministic.
    #[must_use]
    fn resolved(self, terms: &[Expression]) -> Option<(usize, usize)> {
        let dual = self.dual();

        for (unit_index, unit) in terms.iter().enumerate() {
            if unit.info.nullability != ExpressionNullability::NonNull
                || unit.info.volatility == ExpressionVolatility::Volatile
            {
                continue;
            }

            for (index, term) in terms.iter().enumerate() {
                if index != unit_index
                    && let Some(operands) = dual.operands(term)
                    && operands
                        .iter()
                        .any(|operand| are_complementary(unit, operand))
                {
                    return Some((unit_index, index));
                }
            }
        }

        None
    }

    /// Reports whether `operand` is a deterministic, error-free operand shared with `other`.
    #[must_use]
    fn is_factorable(operand: &Expression, other: &[Expression]) -> bool {
        operand.info.volatility != ExpressionVolatility::Volatile
            && operand.info.fallible == ExpressionFallibility::Infallible
            && other.contains(operand)
    }

    /// Finds two dual terms that share at least one deterministic, error-free operand.
    ///
    /// ```sql
    /// (x OR y) AND (x OR z) => x OR (y AND z)
    /// ```
    #[must_use]
    fn factoring(self, terms: &[Expression]) -> Option<(usize, usize)> {
        let dual = self.dual();

        for (first_index, first) in terms.iter().enumerate() {
            let Some(first_operands) = dual.operands(first) else {
                continue;
            };

            for (second_index, second) in terms.iter().enumerate().skip(first_index + 1) {
                let Some(second_operands) = dual.operands(second) else {
                    continue;
                };

                let has_common = first_operands
                    .iter()
                    .any(|operand| Self::is_factorable(operand, second_operands));

                if !has_common {
                    continue;
                }

                let has_first_rest = first_operands
                    .iter()
                    .any(|operand| !Self::is_factorable(operand, second_operands));
                let has_second_rest = second_operands
                    .iter()
                    .any(|operand| !Self::is_factorable(operand, first_operands));

                if has_first_rest && has_second_rest {
                    return Some((first_index, second_index));
                }
            }
        }

        None
    }

    /// Builds the simplest expression equivalent to this connective applied to `operands`.
    ///
    /// Shown for `AND` (`OR` swaps `AND`/`OR` and `TRUE`/`FALSE`):
    ///
    /// ```sql
    /// (x AND y) AND z       => x AND y AND z     -- flattening
    /// x AND TRUE            => x                 -- identity
    /// x AND x               => x                 -- idempotence (deterministic x)
    /// x AND FALSE           => FALSE             -- annihilator (removable terms)
    /// x AND NOT x           => FALSE             -- complement (non-null x, removable terms)
    /// x AND (x OR y)        => x                 -- absorption (deterministic x, removable y)
    /// x AND (NOT x OR y)    => x AND y           -- resolution (non-null, deterministic x)
    /// (x OR y) AND (x OR z) => x OR (y AND z)    -- factoring (deterministic, error-free x)
    /// ```
    pub(super) fn reduce(
        self,
        simplifier: Simplifier,
        operands: impl IntoIterator<Item = Expression>,
    ) -> Expression {
        let dual = self.dual();
        let operands = operands.into_iter();

        // (x AND y) AND z => x AND y AND z
        // x AND TRUE => x
        // x AND x => x
        let mut terms = Vec::with_capacity(operands.size_hint().0);
        for operand in operands {
            self.flatten_into(operand, &mut terms);
        }

        loop {
            // x AND FALSE => FALSE
            // x AND NOT x => FALSE, for a non-null x
            // collapsing to the annihilator drops every term; all terms must be removable.
            let has_annihilator = terms
                .iter()
                .any(|term| term.as_constant() == Some(&Constant::Boolean(self.annihilator())));

            if (has_annihilator || Self::has_complement(&terms))
                && terms.iter().all(|term| simplifier.is_removable(term))
            {
                return Constant::Boolean(self.annihilator()).into();
            }

            if let Some(index) = self.absorbed(simplifier, &terms) {
                terms.remove(index);
                continue;
            }

            if let Some((mut unit_index, index)) = self.resolved(&terms) {
                let term = terms.remove(index);
                unit_index -= usize::from(unit_index > index); // adjust the index for the removed element, if after it

                let Some(unit) = terms.get(unit_index) else {
                    unreachable!("resolved unit index stays in bounds after removing another term");
                };
                let Some(mut remaining) = dual.into_operands(term) else {
                    unreachable!("resolved only selects a dual connective term");
                };

                remaining.retain(|operand| !are_complementary(unit, operand));
                self.splice(&mut terms, index, dual.reduce(simplifier, remaining));
                continue;
            }

            let Some((first_index, second_index)) = self.factoring(&terms) else {
                break;
            };

            let second = terms.remove(second_index); // second is always after first, so no shift in indices needed
            let first = terms.remove(first_index);

            let Some(first_operands) = dual.into_operands(first) else {
                unreachable!("factoring only selects dual connective terms");
            };
            let Some(mut second_operands) = dual.into_operands(second) else {
                unreachable!("factoring only selects dual connective terms");
            };

            let (common, first_rest): (Vec<_>, Vec<_>) = first_operands
                .into_iter()
                .partition(|operand| Self::is_factorable(operand, &second_operands));
            second_operands.retain(|operand| !common.contains(operand));

            let rest = self.reduce(
                simplifier,
                [
                    dual.reduce(simplifier, first_rest),
                    dual.reduce(simplifier, second_operands),
                ],
            );
            let factored = dual.reduce(simplifier, core::iter::once(rest).chain(common));

            self.splice(&mut terms, first_index, factored);
        }

        if terms.len() > 1 {
            return self.build(terms);
        }

        let Some(only) = terms.pop() else {
            return Constant::Boolean(self.identity()).into();
        };

        // `AND`/`OR` gave a bare `NULL` its `bool` type; re-attach `::bool` now that the connective
        // is gone.
        if only.is_sql_unknown() {
            Simplifier::simplify_cast(only, PostgresType::Bool)
        } else {
            only
        }
    }
}
