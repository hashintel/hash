use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, ExpressionNullability, PostgresType,
};

use super::{super::continuation::ContinuationTree, fold_boolean};
use crate::postgres::SIMPLIFIER;

const fn boolean_constant(expression: &Expression) -> Option<bool> {
    if let Some(&query::Constant::Boolean(value)) = expression.as_constant() {
        Some(value)
    } else {
        None
    }
}

/// Branch topology of a boolean-typed [`SwitchInt`] terminator.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) enum BooleanSwitchBranches {
    Two {
        then_branch: Option<ContinuationTree>,
        else_branch: Option<ContinuationTree>,
    },
    Single {
        else_branch: Option<ContinuationTree>,
    },
    NonBoolean {
        branches: Vec<ContinuationTree>,
        else_branch: Option<ContinuationTree>,
    },
}

impl BooleanSwitchBranches {
    pub(super) fn classify(
        values: &[u128],
        mut branches: Vec<ContinuationTree>,
        else_branch: Option<ContinuationTree>,
    ) -> Self {
        match values {
            [0, 1] => Self::Two {
                then_branch: branches.pop(),
                else_branch: branches.pop(),
            },
            [0] => Self::Two {
                then_branch: else_branch,
                else_branch: branches.pop(),
            },
            [1] => Self::Two {
                then_branch: branches.pop(),
                else_branch,
            },
            [] => Self::Single { else_branch },
            _ => Self::NonBoolean {
                branches,
                else_branch,
            },
        }
    }
}

/// Zero-value-arm boolean [`SwitchInt`] validating the discriminant before entering `otherwise`.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct BooleanSingleSwitch {
    pub discriminant: Expression,
    pub else_branch: Option<ContinuationTree>,
}

impl BooleanSingleSwitch {
    pub(super) fn lower(self) -> ContinuationTree {
        let Some(branch) = self.else_branch else {
            return ContinuationTree::reject();
        };

        let condition = fold_boolean(self.discriminant);

        if condition.info.nullability == ExpressionNullability::NonNull {
            return branch;
        }

        if condition.is_null_constant() {
            return match branch {
                ContinuationTree::Return { .. } => ContinuationTree::Return {
                    filter: Expression::from(query::Constant::Null).cast(PostgresType::Bool),
                },
                ContinuationTree::IslandExit { .. }
                | ContinuationTree::Null
                | ContinuationTree::Switch { .. } => ContinuationTree::reject(),
            };
        }

        match branch {
            ContinuationTree::Return { filter } => {
                let filter = fold_boolean(filter);

                ContinuationTree::Return {
                    filter: Expression::case_when(
                        [(condition.grouped().is_not_null(), filter)],
                        None,
                    ),
                }
            }
            other @ (ContinuationTree::IslandExit { .. }
            | ContinuationTree::Null
            | ContinuationTree::Switch { .. }) => {
                if other.is_reject() {
                    return ContinuationTree::reject();
                }

                ContinuationTree::Switch {
                    conditions: vec![(condition.grouped().is_not_null(), other)],
                    else_branch: Some(Box::new(ContinuationTree::reject())),
                }
            }
        }
    }
}

/// Pure-filter two-way boolean branch lowered to 3-valued SQL connectives or `CASE`.
struct BooleanFilterSwitch {
    condition: Expression,
    then_filter: Expression,
    else_filter: Expression,
}

impl BooleanFilterSwitch {
    fn lower(self) -> Expression {
        let Self {
            condition,
            then_filter,
            else_filter,
        } = self;

        if let Some(value) = boolean_constant(&condition) {
            return if value { then_filter } else { else_filter };
        }

        let then_constant = boolean_constant(&then_filter);
        let else_constant = boolean_constant(&else_filter);

        if condition.is_null_constant() {
            let null_bool = || Expression::from(query::Constant::Null).cast(PostgresType::Bool);

            if then_constant == Some(true) {
                return SIMPLIFIER.disjunction([null_bool(), else_filter]);
            }
            if else_constant == Some(true) {
                return SIMPLIFIER.disjunction([null_bool(), then_filter]);
            }

            return null_bool();
        }

        // preserve Kleene 3-valued OR (`UNKNOWN OR TRUE = TRUE`) for PostgreSQL `BitmapOr` scans.
        match (then_constant, else_constant) {
            (Some(true), Some(false)) => return condition,
            (Some(false), Some(true)) => return condition.grouped().not(),
            (Some(true), _) => return SIMPLIFIER.disjunction([condition, else_filter]),
            (_, Some(true)) => {
                return SIMPLIFIER.disjunction([condition.grouped().not(), then_filter]);
            }
            (_, Some(false)) => return SIMPLIFIER.conjunction([condition, then_filter]),
            (Some(false), _) => {
                return SIMPLIFIER.conjunction([condition.grouped().not(), else_filter]);
            }
            (None, None) => {}
        }

        if then_filter == else_filter {
            if condition.info.nullability == ExpressionNullability::NonNull {
                return then_filter;
            }

            return Expression::case_when([(condition.grouped().is_not_null(), then_filter)], None);
        }

        if condition.info.nullability == ExpressionNullability::NonNull {
            Expression::case_when([(condition, then_filter)], Some(else_filter))
        } else {
            let negated = condition.clone().grouped().not();

            Expression::case_when([(condition, then_filter), (negated, else_filter)], None)
        }
    }
}

/// Two-way boolean [`SwitchInt`] lowered to a 3VL predicate or [`ContinuationTree::Switch`].
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct BooleanSwitch {
    pub discriminant: Expression,
    pub then_branch: Option<ContinuationTree>,
    pub else_branch: Option<ContinuationTree>,
}

impl BooleanSwitch {
    pub(super) fn lower(self) -> ContinuationTree {
        let condition = fold_boolean(self.discriminant);

        if let Some(value) = boolean_constant(&condition) {
            let chosen = if value {
                self.then_branch
            } else {
                self.else_branch
            };

            return chosen.unwrap_or_else(ContinuationTree::reject);
        }

        // missing partial switch arms reject (`Return(FALSE)`). Normalizing absent arms before
        // lowering folds partial pure-filter switches into `AND` / `NOT` connectives and collapses
        // every pure-filter island to a single `ContinuationTree::Return`.
        let then_branch = self.then_branch.unwrap_or_else(ContinuationTree::reject);
        let else_branch = self.else_branch.unwrap_or_else(ContinuationTree::reject);

        let (then_branch, else_branch) = match (then_branch, else_branch) {
            (
                ContinuationTree::Return {
                    filter: then_filter,
                },
                ContinuationTree::Return {
                    filter: else_filter,
                },
            ) => {
                let filter = BooleanFilterSwitch {
                    condition,
                    then_filter: fold_boolean(then_filter),
                    else_filter: fold_boolean(else_filter),
                }
                .lower();

                return ContinuationTree::Return { filter };
            }
            pair => pair,
        };

        if condition.is_null_constant() {
            return ContinuationTree::reject();
        }

        if condition.info.nullability == ExpressionNullability::NonNull {
            if then_branch == else_branch {
                return then_branch;
            }

            return ContinuationTree::Switch {
                conditions: vec![(condition, then_branch)],
                else_branch: Some(Box::new(else_branch)),
            };
        }

        // nullable boolean discriminant with at least one `IslandExit` or `Null` branch: SQL `NULL`
        // rejects rather than entering an `IslandExit` arm.
        if else_branch.is_reject() {
            return ContinuationTree::Switch {
                conditions: vec![(condition, then_branch)],
                else_branch: Some(Box::new(ContinuationTree::reject())),
            };
        }
        if then_branch.is_reject() {
            return ContinuationTree::Switch {
                conditions: vec![(condition.grouped().not(), else_branch)],
                else_branch: Some(Box::new(ContinuationTree::reject())),
            };
        }

        let negated = condition.clone().grouped().not();

        ContinuationTree::Switch {
            conditions: vec![(condition, then_branch), (negated, else_branch)],
            else_branch: Some(Box::new(ContinuationTree::reject())),
        }
    }
}
