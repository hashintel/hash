use hash_graph_postgres_store::store::postgres::query::{self, Expression, PostgresType};
use hashql_core::id::{Id as _, snapshot_vec::Snapshot};
use hashql_mir::body::{basic_block::BasicBlockId, terminator::Target};

use super::switch::SwitchLowering;
use crate::postgres::{
    SIMPLIFIER,
    coerce::{Bool, Coerce as _},
    continuation::ContinuationRow,
};

/// Output of compiling a Postgres filter island.
pub(crate) enum CompiledFilter {
    /// Boolean SQL predicate inlined directly into the outer `WHERE` clause.
    Predicate(Expression),
    /// Composite `continuation` SQL expression evaluated in a `CROSS JOIN LATERAL` subquery.
    Continuation(Expression),
}

/// Tree of branch outcomes assembled before projecting a predicate or lifted `continuation` row.
#[derive(PartialEq)]
pub(super) enum ContinuationTree {
    /// Filter body returned a boolean row-retention decision.
    Return { filter: Expression },
    /// Control left the current Postgres island, transferring live-out locals to the interpreter.
    IslandExit {
        block: BasicBlockId,
        locals: Vec<Expression>,
        values: Vec<Expression>,
    },
    /// All-`NULL` placeholder emitted after unrecoverable lowering diagnostics.
    Null,
    /// Multi-way branch over continuation subtrees, projected field-by-field into a lifted `ROW`.
    Switch {
        conditions: Vec<(Expression, Self)>,
        else_branch: Option<Box<Self>>,
    },
}

impl ContinuationTree {
    pub(super) fn reject() -> Self {
        Self::Return {
            filter: Expression::from(query::Constant::Boolean(false)),
        }
    }

    pub(super) const fn is_reject(&self) -> bool {
        matches!(
            self,
            Self::Return { filter }
                if matches!(filter.as_constant(), Some(&query::Constant::Boolean(false)))
        )
    }

    fn into_row(self) -> ContinuationRow {
        let null = || Expression::from(query::Constant::Null);

        match self {
            Self::Return { filter } => ContinuationRow {
                filter: Bool::coerce(filter).or_false(),
                block: null(),
                locals: null(),
                values: null(),
            },
            Self::IslandExit {
                block,
                locals,
                values,
            } => ContinuationRow {
                filter: null(),
                block: Expression::from(query::Constant::U32(block.as_u32())),
                locals: Expression::array_literal(locals, PostgresType::Int4),
                values: Expression::array_literal(values, PostgresType::JsonB),
            },
            Self::Null => ContinuationRow {
                filter: null(),
                block: null(),
                locals: null(),
                values: null(),
            },
            Self::Switch {
                conditions,
                else_branch,
            } => {
                let count = conditions.len();
                let mut filters = Vec::with_capacity(count);
                let mut blocks = Vec::with_capacity(count);
                let mut locals = Vec::with_capacity(count);
                let mut values = Vec::with_capacity(count);

                for (condition, branch) in conditions {
                    let row = branch.into_row();
                    filters.push((condition.clone(), row.filter));
                    blocks.push((condition.clone(), row.block));
                    locals.push((condition.clone(), row.locals));
                    values.push((condition, row.values));
                }

                let else_row = else_branch.map(|branch| (*branch).into_row());
                let (else_filter, else_block, else_locals, else_values) = match else_row {
                    Some(row) => (
                        Some(row.filter),
                        Some(row.block),
                        Some(row.locals),
                        Some(row.values),
                    ),
                    None => (None, None, None, None),
                };

                ContinuationRow {
                    filter: Expression::case_when(filters, else_filter),
                    block: Expression::case_when(blocks, else_block),
                    locals: Expression::case_when(locals, else_locals),
                    values: Expression::case_when(values, else_values),
                }
            }
        }
    }
}

impl From<ContinuationTree> for CompiledFilter {
    /// Lowers a [`ContinuationTree`] into a `WHERE` predicate or a `continuation` composite.
    ///
    /// ```sql
    /// /* Return (pure-filter predicate) */
    /// <bool(filter)>
    ///
    /// /* IslandExit */
    /// ROW(NULL, <block>, ARRAY[<local>, ...]::int4[], ARRAY[<value>, ...]::jsonb[])::continuation
    ///
    /// /* Null */
    /// ROW(NULL, NULL, NULL, NULL)::continuation
    ///
    /// /* Switch (lifted per field, with Return leaves using COALESCE(<bool(filter)>, FALSE)) */
    /// ROW(
    ///   CASE WHEN <cond_0> THEN <filter_0> ... ELSE <else_filter> END,
    ///   CASE WHEN <cond_0> THEN <block_0> ... ELSE <else_block> END,
    ///   CASE WHEN <cond_0> THEN <locals_0> ... ELSE <else_locals> END,
    ///   CASE WHEN <cond_0> THEN <values_0> ... ELSE <else_values> END
    /// )::continuation
    /// ```
    fn from(value: ContinuationTree) -> Self {
        match value {
            ContinuationTree::Return { filter } => {
                let coerced = Bool::coerce(filter).into_expression();

                Self::Predicate(SIMPLIFIER.rewrite_expression(coerced))
            }
            tree @ (ContinuationTree::IslandExit { .. }
            | ContinuationTree::Null
            | ContinuationTree::Switch { .. }) => {
                let row = Expression::from(tree.into_row());

                Self::Continuation(SIMPLIFIER.rewrite_expression(row))
            }
        }
    }
}

/// Work item on the explicit CFG lowering stack.
pub(super) enum Frame<'ctx, 'heap> {
    Compile(BasicBlockId),
    Enter {
        from: BasicBlockId,
        to: Target<'heap>,
    },
    Rollback(Snapshot),
    FinishSwitchInt(SwitchLowering<'ctx, 'heap>),
}
