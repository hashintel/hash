use alloc::vec::Drain;
use core::alloc::{Allocator, AllocatorNightly};

use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, ExpressionKind, ExpressionType,
};
use hashql_core::heap::CollectIn as _;

use super::{super::continuation::ContinuationTree, fold_boolean};
use crate::postgres::{
    SIMPLIFIER,
    coerce::{BitwiseNumeric, Coerce as _, IntegralNumeric},
    types::IntegerType,
};

/// Multi-way integer [`SwitchInt`] lowering state.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct IntegerSwitch<'targets, 'results, A: Allocator + AllocatorNightly> {
    pub discriminant: Expression,
    pub discriminant_kind: Option<IntegerType>,
    pub values: &'targets [u128],
    pub branches: Drain<'results, ContinuationTree<A>, A>,
    pub else_branch: Option<ContinuationTree<A>>,
}

impl<A: Allocator + AllocatorNightly> IntegerSwitch<'_, '_, A> {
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

        let discriminant = match &discriminant.info.r#type {
            ExpressionType::Int4 | ExpressionType::Int8 => discriminant,
            ExpressionType::Numeric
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
            ExpressionType::Bool => BitwiseNumeric::coerce(discriminant).into_expression(),
            ExpressionType::JsonB if self.discriminant_kind != Some(IntegerType::Integer) => {
                BitwiseNumeric::coerce(discriminant).into_expression()
            }
            ExpressionType::Unknown
            | ExpressionType::Untyped
            | ExpressionType::Array(_)
            | ExpressionType::Float8
            | ExpressionType::Numeric
            | ExpressionType::Text { .. }
            | ExpressionType::Uuid
            | ExpressionType::TimestampTz
            | ExpressionType::TstzRange
            | ExpressionType::JsonB
            | ExpressionType::JsonPath
            | ExpressionType::Vector { .. }
            | ExpressionType::Bit { .. }
            | ExpressionType::EntityEdgeKind
            | ExpressionType::EdgeDirection
            | ExpressionType::PrincipalType
            | ExpressionType::PolicyEffect
            | ExpressionType::Continuation
            | ExpressionType::Row(_) => IntegralNumeric::coerce(discriminant).into_expression(),
        };

        self.discriminant = SIMPLIFIER.rewrite_expression(discriminant);
    }

    fn lower_all_returns(
        discriminant: &Expression,
        values: &[u128],
        branches: Drain<'_, ContinuationTree<A>, A>,
        else_branch: Option<ContinuationTree<A>>,
    ) -> ContinuationTree<A> {
        let null_guard = discriminant.info.is_nullable().then(|| {
            (
                discriminant.clone().grouped().is_null(),
                Expression::from(query::Constant::Boolean(false)),
            )
        });

        let arms_iter = values.iter().copied().zip(branches).map(|(value, branch)| {
            let ContinuationTree::Return { filter } = branch else {
                unreachable!("all_returns verified every branch is Return");
            };

            (
                discriminant
                    .clone()
                    .grouped()
                    .equal(Expression::from(query::Constant::I128(value.cast_signed()))),
                fold_boolean(filter),
            )
        });

        let else_expression = match else_branch {
            None => Expression::from(query::Constant::Boolean(false)),
            Some(ContinuationTree::Return { filter }) => fold_boolean(filter),
            Some(
                ContinuationTree::IslandExit { .. }
                | ContinuationTree::Null
                | ContinuationTree::Switch { .. },
            ) => unreachable!("all_returns verified else_branch is None or Return"),
        };

        ContinuationTree::Return {
            filter: Expression::case_when(
                hashql_core::iter::chain_exact(null_guard, arms_iter),
                Some(else_expression),
            ),
        }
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

        debug_assert_eq!(branches.len(), values.len());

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

        let all_returns = branches
            .as_slice()
            .iter()
            .all(|branch| matches!(branch, ContinuationTree::Return { .. }))
            && matches!(else_branch, None | Some(ContinuationTree::Return { .. }));

        if all_returns {
            return Self::lower_all_returns(&discriminant, values, branches, else_branch);
        }

        let null_guard = discriminant.info.is_nullable().then(|| {
            (
                discriminant.clone().grouped().is_null(),
                ContinuationTree::reject(),
            )
        });
        let arms_iter = values.iter().copied().zip(branches).map(|(value, branch)| {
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
