use super::{
    Simplifier,
    analysis::{are_complementary, is_deterministic, is_total},
};
use crate::store::postgres::query::{
    Constant, Expression, ExpressionKind, ExpressionNullability, ExpressionType, PostgresType,
    VariadicExpression, VariadicOperator,
};

/// Two terms of a [`Connective`] that share operands of its dual.
struct Factoring {
    first_index: usize,
    second_index: usize,
    common: Vec<Expression>,
    first_rest: Vec<Expression>,
    second_rest: Vec<Expression>,
}

/// A boolean connective under the three-valued logic of Postgres.
///
/// Every rewrite of `AND` has a mirror image for `OR`. [`Self::reduce`] is written once in terms of
/// the connective's identity, its annihilator and its [dual](Self::dual), and the comments spell
/// each rule for `AND`.
#[derive(Copy, Clone)]
pub(super) enum Connective {
    And,
    Or,
}

impl Connective {
    /// The connective that distributes over this one.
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

    /// The operand that leaves the result to the other operands: `x AND TRUE` is `x`.
    const fn identity(self) -> bool {
        matches!(self, Self::And)
    }

    /// The operand that decides the result alone: `x AND FALSE` is `FALSE`.
    const fn annihilator(self) -> bool {
        !self.identity()
    }

    fn build(self, terms: Vec<Expression>) -> Expression {
        match self {
            Self::And => Expression::all(terms),
            Self::Or => Expression::any(terms),
        }
    }

    /// Returns the operands of `expression` if it is an application of this connective.
    fn operands(self, expression: &Expression) -> Option<&[Expression]> {
        if let &ExpressionKind::Variadic(VariadicExpression { op, ref exprs }) = &expression.kind
            && op == self.operator()
        {
            Some(exprs)
        } else {
            None
        }
    }

    /// Appends the operands of `operand` to `leaves` after flattening nested applications of this
    /// connective.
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

    /// Reports whether `leaf` adds anything to `terms`.
    ///
    /// The identity and a deterministic expression that is already a term add nothing.
    fn admits(self, terms: &[Expression], leaf: &Expression) -> bool {
        leaf.as_constant() != Some(&Constant::Boolean(self.identity()))
            && (!is_deterministic(leaf) || !terms.contains(leaf))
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
                && is_deterministic(term)
                && terms
                    .iter()
                    .skip(index + 1)
                    .any(|later| are_complementary(term, later))
        })
    }

    /// Finds a term that another term makes redundant.
    ///
    /// ```sql
    /// x AND (x OR y)  →  x
    /// ```
    ///
    /// The term that stays has to be deterministic, because it stands for both occurrences. Every
    /// operand that leaves has to be error-free.
    fn absorbed(self, terms: &[Expression]) -> Option<usize> {
        let dual = self.dual();

        for (absorber_index, absorber) in terms.iter().enumerate() {
            let absorber_operands = dual
                .operands(absorber)
                .unwrap_or_else(|| core::slice::from_ref(absorber));

            if !absorber_operands.iter().all(is_deterministic) {
                continue;
            }

            for (index, term) in terms.iter().enumerate() {
                if index != absorber_index
                    && let Some(operands) = dual.operands(term)
                    && absorber_operands
                        .iter()
                        .all(|operand| operands.contains(operand))
                    && operands
                        .iter()
                        .all(|operand| absorber_operands.contains(operand) || is_total(operand))
                {
                    return Some(index);
                }
            }
        }

        None
    }

    /// Finds a term that holds the complement of another term, and returns its other operands.
    ///
    /// ```sql
    /// x AND (NOT x OR y)  →  x AND y
    /// ```
    ///
    /// `x` has to be non-null and deterministic.
    fn resolved(self, terms: &[Expression]) -> Option<(usize, Vec<Expression>)> {
        let dual = self.dual();

        for (unit_index, unit) in terms.iter().enumerate() {
            if unit.info.nullability != ExpressionNullability::NonNull || !is_deterministic(unit) {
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

    /// Finds two terms with common operands.
    ///
    /// ```sql
    /// (x OR y) AND (x OR z)  →  x OR (y AND z)
    /// ```
    ///
    /// `x` has to be deterministic and error-free.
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
                            && is_deterministic(operand)
                            && is_total(operand)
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
    pub(super) fn reduce(self, operands: impl IntoIterator<Item = Expression>) -> Expression {
        let dual = self.dual();

        // (x AND y) AND z => x AND y AND z
        let mut leaves = Vec::new();
        for operand in operands {
            self.flatten(operand, &mut leaves);
        }
        let had_siblings = leaves.len() > 1;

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
            //
            // the result replaces every term, and each of them has to be error-free.
            let has_annihilator = terms
                .iter()
                .any(|term| term.as_constant() == Some(&Constant::Boolean(self.annihilator())));

            if (has_annihilator || Self::has_complement(&terms)) && terms.iter().all(is_total) {
                return Constant::Boolean(self.annihilator()).into();
            }

            if let Some(index) = self.absorbed(&terms) {
                terms.remove(index);
                continue;
            }

            if let Some((index, remaining)) = self.resolved(&terms) {
                terms.remove(index);
                self.splice(&mut terms, index, dual.reduce(remaining));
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

            let rest = self.reduce([dual.reduce(first_rest), dual.reduce(second_rest)]);
            let factored = dual.reduce(core::iter::once(rest).chain(common));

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

        // an operand of `AND` is `bool` to Postgres. A lone `NULL` or parameter has lost that
        // context, and the cast states the type again.
        if only.info.r#type != ExpressionType::Unknown {
            only
        } else if only.is_null_constant() {
            Simplifier::simplify_cast(only, PostgresType::Bool)
        } else if had_siblings && matches!(only.kind, ExpressionKind::Parameter(_)) {
            only.cast(PostgresType::Bool)
        } else {
            only
        }
    }
}
