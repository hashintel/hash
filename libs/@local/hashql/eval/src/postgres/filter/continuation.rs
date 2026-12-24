use core::alloc::{Allocator, AllocatorNightly};

use hash_graph_postgres_store::store::postgres::query::{
    self, Expression, ExpressionNullability, ExpressionType, PostgresType,
};
use hashql_core::id::{Id as _, snapshot_vec::Snapshot};
use hashql_mir::body::{
    basic_block::BasicBlockId,
    terminator::{SwitchTargets, Target},
};

use crate::postgres::{
    coerce::{BitwiseNumeric, Bool, Coerce as _, IntegralNumeric},
    types::IntegerType,
};

/// Continuation value assembled by filter lowering before casting to SQL `continuation`.
pub(super) enum Continuation {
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
}

impl Continuation {
    pub(super) fn reject() -> Self {
        Self::Return {
            filter: Expression::from(query::Constant::Boolean(false)),
        }
    }
}

impl From<Continuation> for Expression {
    /// Packs a `Continuation` into a SQL `continuation` composite value.
    ///
    /// ```sql
    /// -- Return:
    /// ROW(COALESCE(<bool(filter)>, FALSE), NULL, NULL, NULL)::continuation
    ///
    /// -- IslandExit:
    /// ROW(NULL, <block>, ARRAY[<local>, ...]::int4[], ARRAY[<value>, ...]::jsonb[])::continuation
    ///
    /// -- Null:
    /// ROW(NULL, NULL, NULL, NULL)::continuation
    /// ```
    fn from(value: Continuation) -> Self {
        let null = Self::from(query::Constant::Null);

        // row fields match the `continuation` composite type: `(filter, block, locals, values)`
        let fields = match value {
            Continuation::Return { filter } => [
                Bool::coerce(filter).or_false(),
                null.clone(),
                null.clone(),
                null,
            ],
            Continuation::IslandExit {
                block,
                locals,
                values,
            } => [
                null,
                Self::from(query::Constant::U32(block.as_u32())),
                Self::array_literal(locals, PostgresType::Int4),
                Self::array_literal(values, PostgresType::JsonB),
            ],
            Continuation::Null => [null.clone(), null.clone(), null.clone(), null],
        };

        Self::row(fields).cast(PostgresType::Continuation)
    }
}

/// Deferred [`SwitchInt`] state assembled into a `CASE` expression after branch compilation.
///
/// [`SwitchInt`]: hashql_mir::body::terminator::SwitchInt
pub(super) struct SwitchLowering<'targets, 'heap> {
    pub discriminant: Expression,
    pub discriminant_kind: Option<IntegerType>,
    pub targets: &'targets SwitchTargets<'heap>,
}

impl SwitchLowering<'_, '_> {
    /// Assembles a `CASE` expression from the compiled branches on `results`.
    ///
    /// ```sql
    /// -- Boolean discriminant (omitting the NULL arm when non-null):
    /// CASE
    ///   WHEN <disc> IS NULL THEN <reject>
    ///   WHEN NOT(<disc>) THEN <branch_0>
    ///   WHEN <disc> THEN <branch_1>
    ///   ELSE <otherwise>
    /// END
    ///
    /// -- Integer discriminant:
    /// CASE
    ///   WHEN <disc> IS NULL THEN <reject>
    ///   WHEN <disc> = <val_0> THEN <branch_0>
    ///   ...
    ///   ELSE <otherwise>
    /// END
    /// ```
    ///
    /// Branch results sit on top of `results` in `targets.values()` order, followed by an optional
    /// `otherwise` branch result.
    pub(super) fn finish<A>(self, results: &mut Vec<Expression, A>)
    where
        A: Allocator + AllocatorNightly,
    {
        let Self {
            discriminant,
            discriminant_kind,
            targets,
        } = self;

        let else_result = targets
            .has_otherwise()
            .then(|| results.pop().unwrap_or_else(|| unreachable!()));

        let start = results.len() - targets.values().len();
        let branch_results = results.drain(start..);

        debug_assert_eq!(branch_results.len(), targets.values().len());

        let is_boolean_switch = (discriminant_kind == Some(IntegerType::Boolean)
            || discriminant.info.r#type == ExpressionType::Bool)
            && targets.values().iter().all(|&value| value <= 1);

        if is_boolean_switch {
            let discriminant = Bool::coerce(discriminant).into_expression();
            let is_non_null = discriminant.info.nullability == ExpressionNullability::NonNull;
            let mut conditions =
                Vec::with_capacity(targets.values().len() + usize::from(!is_non_null));

            if !is_non_null {
                conditions.push((
                    discriminant.clone().grouped().is_null(),
                    Expression::from(Continuation::reject()),
                ));
            }

            for (&value, then) in targets.values().iter().zip(branch_results) {
                let condition = if value == 0 {
                    discriminant.clone().grouped().not()
                } else {
                    discriminant.clone()
                };
                conditions.push((condition, then));
            }

            results.push(Expression::case_when(conditions, else_result));
            return;
        }

        let discriminant = match discriminant.info.r#type.to_postgres_type() {
            Some(PostgresType::Int4 | PostgresType::Int8) => discriminant,
            Some(PostgresType::Bool) => BitwiseNumeric::coerce(discriminant).into_expression(),
            Some(PostgresType::JsonB) if discriminant_kind != Some(IntegerType::Integer) => {
                BitwiseNumeric::coerce(discriminant).into_expression()
            }
            Some(_) | None => IntegralNumeric::coerce(discriminant).into_expression(),
        };

        let is_non_null = discriminant.info.nullability == ExpressionNullability::NonNull;
        let mut conditions = Vec::with_capacity(targets.values().len() + usize::from(!is_non_null));

        if !is_non_null {
            conditions.push((
                discriminant.clone().grouped().is_null(),
                Expression::from(Continuation::reject()),
            ));
        }

        for (&value, then) in targets.values().iter().zip(branch_results) {
            let condition = discriminant
                .clone()
                .grouped()
                .equal(Expression::from(query::Constant::I128(value.cast_signed())));
            conditions.push((condition, then));
        }

        results.push(Expression::case_when(conditions, else_result));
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
