use super::{Simplifier, analysis::are_complementary};
use crate::store::postgres::query::{
    Constant, Expression, ExpressionFallibility, ExpressionKind, ExpressionNullability,
    ExpressionVolatility, PostgresType, VariadicExpression, VariadicOperator,
};

/// Two terms of a [`Connective`] that share operands of its dual.
struct Factoring {
    first_index: usize,
    second_index: usize,
    common: Vec<Expression>,
    first_rest: Vec<Expression>,
    second_rest: Vec<Expression>,
}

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

    /// Flattens nested applications of this connective into `leaves`.
    fn flatten(self, operand: Expression, leaves: &mut Vec<Expression>) {
        match operand.into_ungrouped() {
            Expression {
                kind: ExpressionKind::Variadic(VariadicExpression { op, exprs }),
                ..
            } if op == self.operator() => {
                for nested in exprs {
                    self.flatten(nested, leaves);
                }
            }
            leaf => leaves.push(leaf),
        }
    }

    /// Reports whether `leaf` contributes a new term to `terms`.
    ///
    /// Drops the identity constant and deterministic duplicates already present in `terms`.
    fn admits(self, terms: &[Expression], leaf: &Expression) -> bool {
        leaf.as_constant() != Some(&Constant::Boolean(self.identity()))
            && (leaf.info.volatility == ExpressionVolatility::Volatile || !terms.contains(leaf))
    }

    /// Inserts the operands of `replacement` into `terms` at `position`.
    fn splice(self, terms: &mut Vec<Expression>, position: usize, replacement: Expression) {
        let mut leaves = Vec::new();
        self.flatten(replacement, &mut leaves);

        let mut cursor = position.min(terms.len());
        for leaf in leaves {
            if self.admits(terms, &leaf) {
                terms.insert(cursor, leaf);
                cursor += 1;
            }
        }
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

    /// Finds a term containing the complement of another term and returns its remaining operands.
    ///
    /// ```sql
    /// x AND (NOT x OR y) => x AND y
    /// ```
    ///
    /// `x` must be non-null and deterministic.
    fn resolved(self, terms: &[Expression]) -> Option<(usize, Vec<Expression>)> {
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
                    let remaining = operands
                        .iter()
                        .filter(|operand| !are_complementary(unit, operand))
                        .cloned()
                        .collect();

                    return Some((index, remaining));
                }
            }
        }

        None
    }

    /// Finds two dual terms that share at least one deterministic, error-free operand.
    ///
    /// ```sql
    /// (x OR y) AND (x OR z) => x OR (y AND z)
    /// ```
    fn factoring(self, terms: &[Expression]) -> Option<Factoring> {
        let dual = self.dual();

        for (first_index, first) in terms.iter().enumerate() {
            let Some(first_operands) = dual.operands(first) else {
                continue;
            };

            for (second_index, second) in terms.iter().enumerate().skip(first_index + 1) {
                let Some(second_operands) = dual.operands(second) else {
                    continue;
                };

                let common: Vec<_> = first_operands
                    .iter()
                    .filter(|operand| {
                        second_operands.contains(operand)
                            && operand.info.volatility != ExpressionVolatility::Volatile
                            && operand.info.fallible == ExpressionFallibility::Infallible
                    })
                    .cloned()
                    .collect();

                if common.is_empty() {
                    continue;
                }

                let rest = |operands: &[Expression]| -> Vec<_> {
                    operands
                        .iter()
                        .filter(|operand| !common.contains(operand))
                        .cloned()
                        .collect()
                };

                let first_rest = rest(first_operands);
                let second_rest = rest(second_operands);

                if !first_rest.is_empty() && !second_rest.is_empty() {
                    return Some(Factoring {
                        first_index,
                        second_index,
                        common,
                        first_rest,
                        second_rest,
                    });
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

        // (x AND y) AND z => x AND y AND z
        let mut leaves = Vec::new();
        for operand in operands {
            self.flatten(operand, &mut leaves);
        }

        // x AND TRUE => x
        // x AND x => x
        let mut terms = Vec::with_capacity(leaves.len());
        for leaf in leaves {
            if self.admits(&terms, &leaf) {
                terms.push(leaf);
            }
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

            if let Some((index, remaining)) = self.resolved(&terms) {
                terms.remove(index);
                self.splice(&mut terms, index, dual.reduce(simplifier, remaining));
                continue;
            }

            let Some(Factoring {
                first_index,
                second_index,
                common,
                first_rest,
                second_rest,
            }) = self.factoring(&terms)
            else {
                break;
            };

            let rest = self.reduce(
                simplifier,
                [
                    dual.reduce(simplifier, first_rest),
                    dual.reduce(simplifier, second_rest),
                ],
            );
            let factored = dual.reduce(simplifier, core::iter::once(rest).chain(common));

            terms.remove(second_index);
            terms.remove(first_index);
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
