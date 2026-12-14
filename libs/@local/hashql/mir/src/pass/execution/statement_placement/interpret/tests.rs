//! Tests for [`InterpreterStatementPlacement`].
#![expect(clippy::min_ident_chars)]

use hashql_core::{heap::Heap, symbol::sym, r#type::environment::Environment};
use hashql_diagnostics::DiagnosticIssues;

use crate::{
    builder::body,
    context::MirContext,
    def::DefId,
    intern::Interner,
    pass::execution::{
        statement_placement::{
            InterpreterStatementPlacement,
            tests::{assert_placement, run_placement},
        },
        tests::make_entity_uuid_eq_body,
    },
};

/// All statement kinds receive costs (universal fallback).
///
/// Tests that the interpreter supports all `RValue` kinds: Load, Binary, Unary,
/// Aggregate (tuple/struct/closure), Apply, and Input. Every assignment gets
/// a cost because the interpreter is the universal fallback target.
#[test]
fn all_statements_supported() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let def_id = DefId::new(42);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (Int), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Int, y: Int, sum: Int, neg: Int,
             tup: (Int, Int), s: (a: Int, b: Int),
             capture: (Int), func: [fn(Int) -> Int], call_result: Int,
             param: Int, result: Bool;

        bb0() {
            x = load 10;
            y = load 20;
            sum = bin.+ x y;
            neg = un.neg sum;
            tup = tuple 1, 2;
            s = struct a: 3, b: 4;
            capture = load env;
            func = closure def_id capture;
            call_result = apply func, 5;
            param = input.load! "param";
            result = load true;
            return result;
        }
    });

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "all_statements_supported",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}

/// All assignments get uniform cost 8 regardless of vertex projections.
///
/// Path costs are charged at the block level via `BasicBlockCostVec`, not per statement.
#[test]
fn traversal_single_path_cost() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?], archived: Bool, result: Bool;
        @proj metadata = vertex.metadata: ?, archived_proj = metadata.archived: Bool;

        bb0() {
            archived = load archived_proj;
            result = un.~ archived;
            return result;
        }
    });

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "traversal_single_path_cost",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}

/// Multiple vertex projections in a statement still get uniform cost 8.
///
/// Path costs from `_1.properties` and `_1.metadata.archived` are charged at the block level.
#[test]
fn traversal_multiple_paths_cost() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> (?, Bool) {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             single: ?, both: (?, Bool);
        @proj properties = vertex.properties: ?,
              metadata = vertex.metadata: ?,
              archived = metadata.archived: Bool;

        bb0() {
            single = load properties;
            both = tuple properties, archived;
            return both;
        }
    });

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "traversal_multiple_paths_cost",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}

/// Composite swallowing is handled at the block level by `BasicBlockCostVec`.
///
/// The interpreter assigns uniform cost 8 to all assignments.
#[test]
fn traversal_swallowing_reduces_cost() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> (?, ?) {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?], result: (?, ?);
        @proj metadata = vertex.metadata: ?,
              record_id = metadata.record_id: ?,
              entity_id = record_id.entity_id: ?,
              web_id = entity_id.web_id: ?;

        bb0() {
            result = tuple web_id, record_id;
            return result;
        }
    });

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "traversal_swallowing_reduces_cost",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}

/// All assignments get uniform cost 8 whether or not they access vertex projections.
///
/// Path-based cost differentiation is handled at the block level.
#[test]
fn non_traversal_unaffected_by_costs() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             props: ?, x: Int, result: Bool;
        @proj properties = vertex.properties: ?;

        bb0() {
            props = load properties;
            x = load 42;
            result = bin.> x 10;
            return result;
        }
    });

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "non_traversal_unaffected_by_costs",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}

/// `StorageLive`/`StorageDead`/`Nop` get `cost!(0)`, assignments get `cost!(8)`.
///
/// Tests the cost differentiation: storage management statements have zero cost
/// because they don't perform computation, while assignments have cost 8.
#[test]
fn storage_statements_zero_cost() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?], x: Int, y: Int, result: Int;

        bb0() {
            let (x.local);
            x = load 10;
            let (y.local);
            y = load 20;
            result = bin.+ x y;
            drop (x.local);
            drop (y.local);
            return result;
        }
    });

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "storage_statements_zero_cost",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}

/// Interpreter placement for `EntityUuid == EntityUuid` with real stdlib types.
///
/// The interpreter is the universal fallback — it must assign costs to all statements,
/// including equality on opaque types like `EntityUuid`.
#[test]
fn eq_opaque_entity_uuid() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = make_entity_uuid_eq_body(&heap, &interner, &env);

    let context = MirContext {
        heap: &heap,
        env: &env,
        interner: &interner,
        diagnostics: DiagnosticIssues::new(),
    };

    let mut placement = InterpreterStatementPlacement::new();
    let (body, statement_costs) = run_placement(&context, &mut placement, body);

    assert_placement(
        "eq_opaque_entity_uuid",
        "interpret",
        &body,
        &context,
        &statement_costs,
    );
}
