use core::alloc::Allocator;

use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, ExpressionKind, ExpressionNullability, PostgresType,
};
use hashql_core::heap::CollectIn as _;

use super::{super::continuation::ContinuationTree, fold_boolean};
use crate::postgres::{
    SIMPLIFIER,
    coerce::{BitwiseNumeric, Coerce as _, IntegralNumeric},
    types::IntegerType,
};

/// Partition of compiled integer [`SwitchInt`] arms into pure-return predicates vs general trees.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
enum IntegerSwitchArms<A: Allocator> {
    AllReturns {
        arms: Vec<(u128, Expression), A>,
        else_filter: Option<Expression>,
    },
    General {
        arms: Vec<(u128, ContinuationTree<A>), A>,
        else_branch: Option<ContinuationTree<A>>,
    },
}

impl<A: Allocator> IntegerSwitchArms<A> {
    fn classify_in(
        values: &[u128],
        branches: impl IntoIterator<Item = ContinuationTree<A>, IntoIter: ExactSizeIterator>,
        else_branch: Option<ContinuationTree<A>>,
        alloc: A,
    ) -> Self
    where
        A: Clone,
    {
        let mut branches = branches.into_iter();

        let mut return_arms = Vec::with_capacity_in(branches.len(), alloc.clone());
        let mut iter = values.iter().copied().zip(branches.by_ref());

        for (value, branch) in &mut iter {
            match branch {
                ContinuationTree::Return { filter } => return_arms.push((value, filter)),
                // we cannot specialize into a simple filter and must fall back to the general
                // switch form.
                other @ (ContinuationTree::IslandExit { .. }
                | ContinuationTree::Null
                | ContinuationTree::Switch { .. }) => {
                    let mut general_arms: Vec<_, _> = return_arms
                        .into_iter()
                        .map(|(arm_value, filter)| (arm_value, ContinuationTree::Return { filter }))
                        .collect_in(alloc);

                    general_arms.push((value, other));
                    general_arms.extend(iter);

                    return Self::General {
                        arms: general_arms,
                        else_branch,
                    };
                }
            }
        }

        match else_branch {
            None => Self::AllReturns {
                arms: return_arms,
                else_filter: None,
            },
            Some(ContinuationTree::Return { filter }) => Self::AllReturns {
                arms: return_arms,
                else_filter: Some(filter),
            },
            Some(other) => Self::General {
                arms: return_arms
                    .into_iter()
                    .map(|(value, filter)| (value, ContinuationTree::Return { filter }))
                    .collect_in(alloc),
                else_branch: Some(other),
            },
        }
    }
}

/// Multi-way integer [`SwitchInt`] lowering state.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct IntegerSwitch<'targets, A: Allocator> {
    pub discriminant: Expression,
    pub discriminant_kind: Option<IntegerType>,
    pub values: &'targets [u128],
    pub branches: Vec<ContinuationTree<A>, A>,
    pub else_branch: Option<ContinuationTree<A>>,
}

impl<A: Allocator> IntegerSwitch<'_, A> {
    fn coerce_discriminant(&mut self) {
        let discriminant = core::mem::replace(
            &mut self.discriminant,
            Expression::from(query::Constant::Null),
        );
        let discriminant = SIMPLIFIER.rewrite_expression(discriminant);
        let discriminant =
            if let Some(&query::Constant::Boolean(value)) = discriminant.as_constant() {
                Expression::from(query::Constant::U32(u32::from(value)))
            } else {
                discriminant
            };

        let discriminant = match discriminant.info.r#type.to_postgres_type() {
            Some(PostgresType::Int4 | PostgresType::Int8) => discriminant,
            Some(PostgresType::Numeric)
                if matches!(
                    discriminant.ungrouped().kind,
                    ExpressionKind::Constant(
                        query::Constant::U32(_)
                            | query::Constant::I128(_)
                            | query::Constant::U128(_)
                    )
                ) =>
            {
                discriminant
            }
            Some(PostgresType::Bool) => BitwiseNumeric::coerce(discriminant).into_expression(),
            Some(PostgresType::JsonB) if self.discriminant_kind != Some(IntegerType::Integer) => {
                BitwiseNumeric::coerce(discriminant).into_expression()
            }
            Some(_) | None => IntegralNumeric::coerce(discriminant).into_expression(),
        };

        self.discriminant = SIMPLIFIER.rewrite_expression(discriminant);
    }

    /// Lowers a multi-way integer switch into a pure-filter `CASE` or [`ContinuationTree::Switch`].
    ///
    /// ```sql
    /// /* Nullable discriminant (omitting the IS NULL arm when non-null) */
    /// CASE
    ///   WHEN <disc> IS NULL THEN FALSE
    ///   WHEN <disc> = <val_0> THEN <branch_0>
    ///   ...
    ///   ELSE <else_branch>
    /// END
    /// ```
    pub(super) fn lower_in(mut self, alloc: A) -> ContinuationTree<A>
    where
        A: Clone,
    {
        self.coerce_discriminant();

        let Self {
            discriminant,
            discriminant_kind: _,
            values,
            branches,
            else_branch,
        } = self;

        if discriminant.is_null_constant() {
            return ContinuationTree::reject();
        }

        let constant_value = match discriminant.as_constant() {
            Some(&query::Constant::U32(value)) => Some(i128::from(value)),
            Some(&query::Constant::I128(value)) => Some(value),
            Some(&query::Constant::U128(value)) => match i128::try_from(value) {
                Ok(signed) => Some(signed),
                Err(_) => return else_branch.unwrap_or_else(ContinuationTree::reject),
            },
            _ => None,
        };

        if let Some(constant) = constant_value {
            for (&value, branch) in values.iter().zip(branches) {
                if value.cast_signed() == constant {
                    return branch;
                }
            }

            return else_branch.unwrap_or_else(ContinuationTree::reject);
        }

        let is_nullable = discriminant.info.nullability != ExpressionNullability::NonNull;

        match IntegerSwitchArms::classify_in(values, branches, else_branch, alloc.clone()) {
            IntegerSwitchArms::AllReturns { arms, else_filter } => {
                let null_guard = is_nullable.then(|| {
                    (
                        discriminant.clone().grouped().is_null(),
                        Expression::from(query::Constant::Boolean(false)),
                    )
                });
                let arms_iter = arms.into_iter().map(|(value, filter)| {
                    (
                        discriminant
                            .clone()
                            .grouped()
                            .equal(Expression::from(query::Constant::I128(value.cast_signed()))),
                        fold_boolean(filter),
                    )
                });

                let else_expression = else_filter.map_or_else(
                    || Expression::from(query::Constant::Boolean(false)),
                    fold_boolean,
                );

                ContinuationTree::Return {
                    filter: Expression::case_when(
                        hashql_core::iter::chain_exact(null_guard, arms_iter),
                        Some(else_expression),
                    ),
                }
            }
            IntegerSwitchArms::General { arms, else_branch } => {
                let null_guard = is_nullable.then(|| {
                    (
                        discriminant.clone().grouped().is_null(),
                        ContinuationTree::reject(),
                    )
                });

                let arms_iter = arms.into_iter().map(|(value, branch)| {
                    (
                        discriminant
                            .clone()
                            .grouped()
                            .equal(Expression::from(query::Constant::I128(value.cast_signed()))),
                        branch,
                    )
                });

                ContinuationTree::Switch {
                    conditions: hashql_core::iter::chain_exact(null_guard, arms_iter)
                        .collect_in(alloc.clone()),
                    else_branch: Some(Box::new_in(
                        else_branch.unwrap_or_else(ContinuationTree::reject),
                        alloc,
                    )),
                }
            }
        }
    }
}
