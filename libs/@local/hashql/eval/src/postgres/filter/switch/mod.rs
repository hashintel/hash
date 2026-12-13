use core::alloc::{Allocator, AllocatorNightly};

use hash_graph_postgres_store::store::postgres::query::{Expression, ExpressionType};
use hashql_core::heap::CollectIn as _;
use hashql_mir::body::terminator::SwitchTargets;

use self::{
    boolean::{BooleanSingleSwitch, BooleanSwitch, BooleanSwitchBranches},
    integer::IntegerSwitch,
};
use super::continuation::ContinuationTree;
use crate::postgres::{
    SIMPLIFIER,
    coerce::{Bool, Coerce as _},
    types::IntegerType,
};

mod boolean;
mod integer;

fn fold_boolean(expression: Expression) -> Expression {
    SIMPLIFIER.rewrite_expression(Bool::coerce(expression).into_expression())
}

/// Deferred [`SwitchInt`] state assembled into a [`ContinuationTree`] after branch compilation.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct SwitchLowering<'targets, 'heap> {
    pub discriminant: Expression,
    pub discriminant_kind: Option<IntegerType>,
    pub targets: &'targets SwitchTargets<'heap>,
}

impl SwitchLowering<'_, '_> {
    /// Pops compiled branch outcomes from `results` and pushes the lowered [`ContinuationTree`].
    ///
    /// ```sql
    /// /* Pure-filter boolean (folding constant arms to 3VL AND / OR / NOT) */
    /// <disc> OR <else>
    /// <disc> AND <then>
    /// CASE
    ///   WHEN <disc> THEN <then>
    ///   WHEN NOT(<disc>) THEN <else>
    /// END
    ///
    /// /* Hybrid boolean (using ELSE <else> directly when <disc> is non-null) */
    /// CASE
    ///   WHEN <disc> THEN <then>
    ///   WHEN NOT(<disc>) THEN <else>
    ///   ELSE <reject>
    /// END
    ///
    /// /* Integer discriminant (omitting the NULL arm when non-null) */
    /// CASE
    ///   WHEN <disc> IS NULL THEN <reject>
    ///   WHEN <disc> = <val_0> THEN <branch_0>
    ///   ...
    ///   ELSE <otherwise>
    /// END
    /// ```
    ///
    /// Branch outcomes sit on top of `results` in `targets.values()` order, followed by an optional
    /// `otherwise` branch outcome.
    pub(super) fn finish_in<A>(self, results: &mut Vec<ContinuationTree<A>, A>, alloc: A)
    where
        A: Allocator + AllocatorNightly + Clone,
    {
        let Self {
            discriminant,
            discriminant_kind,
            targets,
        } = self;

        let else_branch = targets
            .has_otherwise()
            .then(|| results.pop().unwrap_or_else(|| unreachable!()));

        let start = results.len() - targets.values().len();
        let branches: Vec<_, _> = results.drain(start..).collect_in(alloc.clone());
        debug_assert_eq!(branches.len(), targets.values().len());

        let is_boolean = discriminant_kind == Some(IntegerType::Boolean)
            || discriminant.info.r#type == ExpressionType::Bool;

        let (branches, else_branch) = if is_boolean {
            match BooleanSwitchBranches::classify(targets.values(), branches, else_branch) {
                BooleanSwitchBranches::Two {
                    then_branch,
                    else_branch,
                } => {
                    let lowered = BooleanSwitch {
                        discriminant,
                        then_branch,
                        else_branch,
                    }
                    .lower_in(alloc);

                    results.push(lowered);
                    return;
                }
                BooleanSwitchBranches::Single { else_branch } => {
                    let lowered = BooleanSingleSwitch {
                        discriminant,
                        else_branch,
                    }
                    .lower_in(alloc);

                    results.push(lowered);
                    return;
                }
                BooleanSwitchBranches::NonBoolean {
                    branches,
                    else_branch,
                } => (branches, else_branch),
            }
        } else {
            (branches, else_branch)
        };

        let lowered = IntegerSwitch {
            discriminant,
            discriminant_kind,
            values: targets.values(),
            branches,
            else_branch,
        }
        .lower_in(alloc);
        results.push(lowered);
    }
}
