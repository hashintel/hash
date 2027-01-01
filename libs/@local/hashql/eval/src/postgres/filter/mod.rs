//! CFG-to-SQL lowering for graph-read filter bodies.
//!
//! [`GraphReadFilterCompiler`] compiles a Postgres-placed filter island ([`IslandNode`]) into a
//! [`CompiledFilter`]:
//!
//! - Pure-filter islands (every reachable path ends in [`TerminatorKind::Return`] or
//!   [`TerminatorKind::Unreachable`] with zero exits) lower directly to a boolean SQL
//!   [`Expression`] ([`CompiledFilter::Predicate`]) inlined into the outer `WHERE` clause.
//! - Islands with at least one reachable exit to the host interpreter (or an unsupported
//!   terminator) lower to a composite `ROW(filter, block, locals, values)::continuation` expression
//!   ([`CompiledFilter::Continuation`]) evaluated inside a `CROSS JOIN LATERAL` subquery.
//!
//! Unsupported constructs record diagnostics and lower to `NULL` placeholders so compilation can
//! report multiple issues in one pass.

use core::alloc::{Allocator, AllocatorNightly};

use hash_graph_postgres_store::store::postgres::query::{self, Expression};
use hashql_core::{
    graph::Predecessors as _,
    id::{Id as _, IdSnapshotVec, snapshot_vec::AppendOnly},
    span::SpanId,
    r#type::TypeId,
};
use hashql_diagnostics::DiagnosticIssues;
use hashql_mir::{
    body::{
        Body,
        basic_block::{BasicBlock, BasicBlockId},
        local::{Local, LocalSnapshotVec},
        rvalue::{Binary, RValue, Unary},
        statement::{Assign, Statement, StatementKind},
        terminator::{Goto, Return, SwitchInt, Target, TerminatorKind},
    },
    pass::execution::{IslandNode, TargetId},
};

use self::{
    continuation::{ContinuationTree, Frame},
    operand::OperandLowering,
    operator::{OperatorLowering, SqlBinOp},
    switch::SwitchLowering,
};
use super::{
    DatabaseContext,
    coerce::{Coerce as _, Jsonb},
    error::{closure_application, graph_read_terminator, projected_assignment},
    types::IntegerType,
};
use crate::{context::CodeGenerationContext, error::EvalDiagnosticIssues};

mod arithmetic;
mod bitwise;
mod continuation;
mod operand;
mod operator;
mod switch;
#[cfg(test)]
mod tests;

pub(crate) use self::continuation::CompiledFilter;

/// Compiles a Postgres island of a graph-read filter body into a [`CompiledFilter`].
///
/// Tracks MIR locals as SQL expressions with snapshot and rollback across branches. Lowers
/// unsupported constructs to `NULL` and collects diagnostics for [`Self::into_diagnostics`].
pub(crate) struct GraphReadFilterCompiler<'ctx, 'heap, A: Allocator, S: Allocator> {
    context: &'ctx CodeGenerationContext<'ctx, 'heap, A>,

    body: &'ctx Body<'heap>,
    env: Local,

    locals: LocalSnapshotVec<Option<Expression>, AppendOnly, S>,
    diagnostics: EvalDiagnosticIssues,

    scratch: S,
}

impl<'ctx, 'heap, A: Allocator, S: Allocator> GraphReadFilterCompiler<'ctx, 'heap, A, S> {
    pub(crate) fn new(
        context: &'ctx CodeGenerationContext<'ctx, 'heap, A>,
        body: &'ctx Body<'heap>,
        env: Local,
        scratch: S,
    ) -> Self
    where
        S: Clone,
    {
        Self {
            context,
            body,
            env,
            locals: IdSnapshotVec::new_in(scratch.clone()),
            diagnostics: DiagnosticIssues::new(),
            scratch,
        }
    }

    pub(crate) fn into_diagnostics(self) -> EvalDiagnosticIssues {
        self.diagnostics
    }

    fn entry_block(&self, island: &IslandNode) -> BasicBlockId {
        for block in island.members() {
            if self
                .body
                .basic_blocks
                .predecessors(block)
                .all(|predecessor| !island.contains(predecessor))
            {
                return block;
            }
        }

        unreachable!("every Postgres island has an entry block")
    }

    const fn operands<'compiler, 'db>(
        &'compiler mut self,
        db: &'db mut DatabaseContext<'heap, A>,
        span: SpanId,
    ) -> OperandLowering<'compiler, 'ctx, 'heap, 'db, A, S> {
        OperandLowering {
            env: self.context.env,
            body: self.body,
            env_local: self.env,
            db,
            locals: &self.locals,
            diagnostics: &mut self.diagnostics,
            span,
        }
    }

    const fn operators(
        &mut self,
        span: SpanId,
        expected_type: Option<TypeId>,
    ) -> OperatorLowering<'_, 'heap> {
        OperatorLowering {
            env: self.context.env,
            body: self.body,
            diagnostics: &mut self.diagnostics,
            span,
            expected_type,
        }
    }

    fn compile_rvalue(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        span: SpanId,
        rvalue: &RValue<'heap>,
        expected_type: Option<TypeId>,
    ) -> Expression {
        match rvalue {
            RValue::Load(operand) => self.operands(db, span).expression(operand),
            RValue::Binary(Binary { op, left, right }) => {
                let mut operands = self.operands(db, span);
                let left = operands.operand(left);
                let right = operands.operand(right);

                self.operators(span, expected_type)
                    .binary(SqlBinOp::from(*op), left, right)
            }
            RValue::Unary(Unary { op, operand }) => {
                let operand = self.operands(db, span).operand(operand);

                self.operators(span, expected_type).unary(*op, operand)
            }
            RValue::Aggregate(aggregate) => self.operands(db, span).aggregate(aggregate),
            RValue::Input(input) => self.operands(db, span).input(input),
            RValue::Apply(_) => {
                self.diagnostics.push(closure_application(span));
                Expression::from(query::Constant::Null)
            }
        }
    }

    fn compile_statement(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        statement: &Statement<'heap>,
    ) {
        let Assign { lhs, rhs } = match &statement.kind {
            StatementKind::Assign(assign) => assign,
            StatementKind::Nop | StatementKind::StorageLive(_) | StatementKind::StorageDead(_) => {
                return;
            }
        };

        if !lhs.projections.is_empty() {
            self.diagnostics.push(projected_assignment(statement.span));
            return;
        }

        let expected_type = Some(lhs.type_id(&self.body.local_decls));

        let rvalue = self.compile_rvalue(db, statement.span, rhs, expected_type);
        self.locals.insert(lhs.local, rvalue);
    }

    fn assign_params(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        span: SpanId,
        target: &Target<'heap>,
    ) -> &'ctx BasicBlock<'heap> {
        let target_block = &self.body.basic_blocks[target.block];
        debug_assert_eq!(target_block.params.len(), target.args.len());

        for (&parameter, argument) in target_block.params.iter().zip(target.args.iter()) {
            let expression = self.operands(db, span).expression(argument);
            self.locals.insert(parameter, expression);
        }

        target_block
    }

    fn compile_island_exit(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        span: SpanId,
        current: BasicBlockId,
        target: &Target<'heap>,
    ) -> ContinuationTree<S>
    where
        S: AllocatorNightly + Clone,
    {
        let live_out = &self.context.live_out[(self.body.id, current)];

        let mut locals =
            Vec::with_capacity_in(target.args.len() + live_out.count(), self.scratch.clone());
        let mut values =
            Vec::with_capacity_in(target.args.len() + live_out.count(), self.scratch.clone());

        // block parameters of the jump target precede remaining live-out locals
        let target_block = &self.body.basic_blocks[target.block];
        debug_assert_eq!(target_block.params.len(), target.args.len());

        for (&parameter, argument) in target_block.params.iter().zip(target.args) {
            let compiled = self.operands(db, span).expression(argument);

            locals.push(Expression::from(query::Constant::U32(parameter.as_u32())));
            values.push(Jsonb::coerce(compiled).into_expression());
        }

        for local in live_out {
            let compiled = self
                .locals
                .lookup(local)
                .cloned()
                .unwrap_or_else(|| unreachable!("use before def"));

            locals.push(Expression::from(query::Constant::U32(local.as_u32())));
            values.push(Jsonb::coerce(compiled).into_expression());
        }

        ContinuationTree::IslandExit {
            block: target.block,
            locals,
            values,
        }
    }

    fn compile_blocks(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        stack: &mut Vec<Frame<'ctx, 'heap>, S>,
        results: &mut Vec<ContinuationTree<S>, S>,
        start: BasicBlockId,
        island: &IslandNode,
    ) where
        S: AllocatorNightly + Clone,
    {
        let mut block_id = start;

        loop {
            let block = &self.body.basic_blocks[block_id];

            for statement in &block.statements {
                self.compile_statement(db, statement);
            }

            let terminator_span = block.terminator.span;

            match &block.terminator.kind {
                TerminatorKind::Goto(Goto { target }) => {
                    if !island.contains(target.block) {
                        let exit = self.compile_island_exit(db, terminator_span, block_id, target);
                        results.push(exit);

                        break;
                    }

                    self.assign_params(db, terminator_span, target);
                    block_id = target.block;
                }
                TerminatorKind::SwitchInt(SwitchInt {
                    discriminant,
                    targets,
                }) => {
                    let discriminant_kind =
                        IntegerType::of_operand(self.context.env, self.body, discriminant);
                    let discriminant = self.operands(db, terminator_span).expression(discriminant);

                    stack.push(Frame::FinishSwitchInt(SwitchLowering {
                        discriminant,
                        discriminant_kind,
                        targets,
                    }));

                    // push targets in reverse so the first target compiles first
                    if let Some(otherwise) = targets.otherwise() {
                        stack.push(Frame::Enter {
                            from: block_id,
                            to: otherwise,
                        });
                    }

                    for (_, target) in targets.iter().rev() {
                        stack.push(Frame::Enter {
                            from: block_id,
                            to: target,
                        });
                    }

                    break;
                }
                TerminatorKind::Return(Return { value }) => {
                    let filter = self.operands(db, terminator_span).expression(value);
                    results.push(ContinuationTree::Return { filter });

                    break;
                }
                TerminatorKind::GraphRead(_) => {
                    self.diagnostics
                        .push(graph_read_terminator(block.terminator.span));
                    results.push(ContinuationTree::Null);
                    break;
                }
                TerminatorKind::Unreachable => {
                    results.push(ContinuationTree::reject());

                    break;
                }
            }
        }
    }

    pub(crate) fn compile_body(
        &mut self,
        db: &mut DatabaseContext<'heap, A>,
        island: &IslandNode,
    ) -> CompiledFilter
    where
        S: AllocatorNightly + Clone,
    {
        debug_assert_eq!(island.target(), TargetId::Postgres);

        let mut stack = Vec::new_in(self.scratch.clone());
        stack.push(Frame::Compile(self.entry_block(island)));

        let mut results = Vec::new_in(self.scratch.clone());

        while let Some(frame) = stack.pop() {
            match frame {
                Frame::Compile(start) => {
                    self.compile_blocks(db, &mut stack, &mut results, start, island);
                }

                Frame::Enter { from, to: target } => {
                    let span = self.body.basic_blocks[from].terminator.span;

                    if !island.contains(target.block) {
                        let exit = self.compile_island_exit(db, span, from, &target);

                        results.push(exit);
                        continue;
                    }

                    let snapshot = self.locals.snapshot();

                    self.assign_params(db, span, &target);

                    stack.push(Frame::Rollback(snapshot));
                    stack.push(Frame::Compile(target.block));
                }

                Frame::Rollback(snapshot) => {
                    self.locals.rollback_to(snapshot);
                }

                Frame::FinishSwitchInt(switch) => {
                    switch.finish_in(&mut results, self.scratch.clone());
                }
            }
        }

        let result = results.pop().expect("no result produced");
        debug_assert!(results.is_empty());

        result.compile_in(self.scratch.clone())
    }
}
