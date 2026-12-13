use core::alloc::Allocator;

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
pub(super) enum ContinuationTree<A: Allocator> {
    /// Filter body returned a boolean row-retention decision.
    Return { filter: Expression },
    /// Control left the current Postgres island, transferring live-out locals to the interpreter.
    IslandExit {
        block: BasicBlockId,
        locals: Vec<Expression, A>,
        values: Vec<Expression, A>,
    },
    /// All-`NULL` placeholder emitted after unrecoverable lowering diagnostics.
    Null,
    /// Multi-way branch over continuation subtrees, projected field-by-field into a lifted `ROW`.
    Switch {
        conditions: Vec<(Expression, Self), A>,
        else_branch: Option<Box<Self, A>>,
    },
}

impl<A: Allocator> ContinuationTree<A> {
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

    fn into_row_in(self, alloc: A) -> ContinuationRow
    where
        A: Clone,
    {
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
                // Postgres resolves a `CASE` whose results are all untyped `NULL` to `text`. a
                // switch whose arms all exit builds one, inside a `CASE` of `bool` results.
                // - https://www.postgresql.org/docs/current/typeconv-union-case.html
                filter: null().cast(PostgresType::Bool),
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
                let mut filters = Vec::with_capacity_in(count, alloc.clone());
                let mut blocks = Vec::with_capacity_in(count, alloc.clone());
                let mut locals = Vec::with_capacity_in(count, alloc.clone());
                let mut values = Vec::with_capacity_in(count, alloc.clone());

                // every field repeats the condition, and the copies must agree for the row to
                // describe a single arm. The lowering builds nothing volatile: `query::Function`
                // has no volatile member and no table is sampled. Its one scalar subquery
                // (`traverse::provenance::eval_sources`) aggregates in order without a `LIMIT`.
                for (condition, branch) in conditions {
                    let row = branch.into_row_in(alloc.clone());

                    filters.push((condition.clone(), row.filter));
                    blocks.push((condition.clone(), row.block));
                    locals.push((condition.clone(), row.locals));
                    values.push((condition, row.values));
                }

                let else_row = else_branch.map(|branch| branch.into_row_in(alloc));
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

    /// Lowers a [`ContinuationTree`] into a `WHERE` predicate or a `continuation` composite.
    ///
    /// ```sql
    /// /* Return (pure-filter predicate) */
    /// <bool(filter)>
    ///
    /// /* IslandExit */
    /// ROW(NULL::bool, <block>, ARRAY[<local>, ...]::int4[], ARRAY[<value>, ...]::jsonb[])::continuation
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
    pub(super) fn compile_in(self, alloc: A) -> CompiledFilter
    where
        A: Clone,
    {
        match self {
            Self::Return { filter } => {
                let coerced = Bool::coerce(filter).into_expression();

                CompiledFilter::Predicate(SIMPLIFIER.rewrite_expression(coerced))
            }
            tree @ (Self::IslandExit { .. } | Self::Null | Self::Switch { .. }) => {
                let row = Expression::from(tree.into_row_in(alloc));

                CompiledFilter::Continuation(SIMPLIFIER.rewrite_expression(row))
            }
        }
    }
}

impl<A: Allocator> PartialEq for ContinuationTree<A> {
    #[inline]
    fn eq(&self, other: &Self) -> bool {
        match (self, other) {
            (Self::Return { filter: lhs_filter }, Self::Return { filter: rhs_filter }) => {
                lhs_filter == rhs_filter
            }
            (
                Self::IslandExit {
                    block: lhs_block,
                    locals: lhs_locals,
                    values: lhs_values,
                },
                Self::IslandExit {
                    block: rhs_block,
                    locals: rhs_locals,
                    values: rhs_values,
                },
            ) => lhs_block == rhs_block && lhs_locals == rhs_locals && lhs_values == rhs_values,
            (
                Self::Switch {
                    conditions: lhs_conditions,
                    else_branch: lhs_else_branch,
                },
                Self::Switch {
                    conditions: rhs_conditions,
                    else_branch: rhs_else_branch,
                },
            ) => lhs_conditions == rhs_conditions && lhs_else_branch == rhs_else_branch,
            _ => core::mem::discriminant(self) == core::mem::discriminant(other),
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
