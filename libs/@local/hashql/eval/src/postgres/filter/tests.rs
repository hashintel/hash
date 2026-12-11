//! MIR builder snapshot tests for the Postgres filter compiler.
//!
//! These tests construct MIR bodies programmatically via the `body!` macro, run the full execution
//! analysis pipeline to compute island boundaries, and compile the Postgres islands to SQL. This
//! exercises MIR constructs in the compiler that J-Expr cannot yet produce, either because
//! HIR specialization does not yet lower the intrinsic or because the type system cannot yet
//! resolve the access.

use alloc::alloc::Global;
use std::path::PathBuf;

use hash_graph_postgres_store::store::postgres::query::{Expression, Transpile as _};
use hashql_core::{
    heap::{self, Heap, Scratch, SymbolAllocator as _},
    id::Id as _,
    module::std_lib::graph::types::knowledge::entity as entity_types,
    symbol::sym,
    r#type::{TypeBuilder, TypeId, environment::Environment},
    value,
};
use hashql_hir::node::operation::InputOp;
use hashql_mir::{
    body::{
        Source,
        basic_block::BasicBlockId,
        constant::Constant,
        local::Local,
        operand::Operand,
        place::Place,
        terminator::{GraphRead, GraphReadBody, GraphReadHead, GraphReadTail},
    },
    builder::{BodyBuilder, body},
    def::DefId,
    intern::Interner,
    pass::execution::{IslandKind, TargetId},
};
use insta::{Settings, assert_snapshot};

use super::{CompiledFilter, GraphReadFilterCompiler};
use crate::{
    context::CodeGenerationContext,
    postgres::{
        DatabaseContext, PostgresCompiler, PreparedQuery, SIMPLIFIER,
        tests::{CompilationFixture, format_body, lint_sql},
    },
};

struct FilterIslandReport {
    entry_block: BasicBlockId,
    target: TargetId,
    sql: String,
}

struct FilterReport {
    body: String,
    islands: Vec<FilterIslandReport>,
}

impl core::fmt::Display for FilterReport {
    fn fmt(&self, fmt: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        writeln!(fmt, "{:=^80}\n", " MIR ")?;
        write!(fmt, "{}", self.body)?;

        for island in &self.islands {
            let label = format!(
                " Island (entry: bb{}, target: {}) ",
                island.entry_block.as_u32(),
                island.target,
            );
            writeln!(fmt, "\n{label:=^80}\n")?;
            write!(fmt, "{}", island.sql)?;
        }
        Ok(())
    }
}

fn compiled_expression(compiled: CompiledFilter) -> Expression {
    match compiled {
        CompiledFilter::Predicate(expression) | CompiledFilter::Continuation(expression) => {
            expression
        }
    }
}

fn compile_filter_islands<'heap>(
    fixture: &CompilationFixture<'heap>,
    heap: &'heap Heap,
) -> FilterReport {
    let mut scratch = Scratch::new();
    let def = fixture.def();

    let context = CodeGenerationContext::new_in(
        &fixture.env,
        &fixture.interner,
        &fixture.bodies,
        &fixture.execution,
        heap,
        scratch.as_mut_scope(),
    );

    let body = &fixture.bodies[def];
    let residual = fixture.execution[def]
        .as_ref()
        .expect("residual should exist");

    let mut island_reports = Vec::new();

    for (_, island) in residual
        .islands
        .find(TargetId::Postgres)
        .filter(|(_, node)| matches!(node.kind(), IslandKind::Exec(_)))
    {
        let mut db = DatabaseContext::new_in(heap);
        let mut compiler = GraphReadFilterCompiler::new(&context, body, Local::ENV, Global);
        let entry_block = compiler.entry_block(island);

        let expression = compiled_expression(compiler.compile_body(&mut db, island));
        let diagnostics = compiler.into_diagnostics();

        assert!(
            diagnostics.is_empty(),
            "unexpected diagnostics from filter compilation",
        );

        let sql = SIMPLIFIER
            .simplify_expression(expression)
            .transpile_to_string();

        // Wrap in SELECT so sqruff can parse the expression, then strip the
        // prefix and re-indent.
        let fixed = lint_sql(&format!("SELECT {sql}"));
        let fixed: String = fixed
            .strip_prefix("SELECT\n")
            .or_else(|| fixed.strip_prefix("SELECT "))
            .expect("linted query should start with SELECT")
            .lines()
            .map(|line| line.strip_prefix("    ").unwrap_or(line))
            .intersperse("\n")
            .collect();

        island_reports.push(FilterIslandReport {
            entry_block,
            target: island.target(),
            sql: fixed,
        });
    }

    island_reports.sort_by_key(|report| report.entry_block.as_u32());

    FilterReport {
        body: format_body(fixture, heap),
        islands: island_reports,
    }
}

struct QueryReport {
    body: String,
    sql: String,
    parameters: String,
}

impl core::fmt::Display for QueryReport {
    fn fmt(&self, fmt: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        writeln!(fmt, "{:=^80}\n", " MIR ")?;
        write!(fmt, "{}", self.body)?;

        writeln!(fmt, "\n{:=^80}\n", " SQL ")?;
        write!(fmt, "{}", self.sql)?;

        if !self.parameters.is_empty() {
            writeln!(fmt, "\n{:=^80}\n", " Parameters ")?;
            write!(fmt, "{}", self.parameters)?;
        }
        Ok(())
    }
}

fn compile_full_query<'heap>(
    fixture: &CompilationFixture<'heap>,
    heap: &'heap Heap,
) -> QueryReport {
    let mut scratch = Scratch::new();
    let def = fixture.def();

    let mut context = CodeGenerationContext::new_in(
        &fixture.env,
        &fixture.interner,
        &fixture.bodies,
        &fixture.execution,
        heap,
        scratch.as_mut_scope(),
    );

    let mut filters = hashql_core::heap::Vec::new_in(heap);
    filters.push(GraphReadBody::Filter(def, Local::ENV));

    let read = hashql_mir::body::terminator::GraphRead {
        head: hashql_mir::body::terminator::GraphReadHead::Entity {
            axis: hashql_mir::body::operand::Operand::Place(hashql_mir::body::place::Place::local(
                Local::ENV,
            )),
        },
        body: filters,
        tail: hashql_mir::body::terminator::GraphReadTail::Collect,
        target: BasicBlockId::START,
    };

    let prepared_query = {
        let mut compiler = PostgresCompiler::new_in(&mut context, scratch.as_mut_scope());
        compiler.compile_graph_read(&read)
    };

    assert!(
        context.diagnostics.is_empty(),
        "unexpected diagnostics from full compilation",
    );

    let parameters = format!("{}", prepared_query.parameters);

    QueryReport {
        body: format_body(fixture, heap),
        sql: lint_sql(&prepared_query.transpile().to_string()),
        parameters,
    }
}

fn snapshot_settings() -> Settings {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let mut settings = Settings::clone_current();
    settings.set_snapshot_path(dir.join("tests/ui/postgres/filter"));
    settings.set_prepend_module_to_snapshot(false);
    settings
}

/// Diamond CFG converging at `bb3` within one Postgres island.
///
/// Exercises local snapshot and rollback across branches and `CASE` assembly.
#[test]
fn diamond_cfg_merge() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             cond: Bool, result: Bool;

        bb0() {
            cond = input.load! "flag";
            if cond then bb1() else bb2();
        },
        bb1() {
            goto bb3(true);
        },
        bb2() {
            goto bb3(false);
        },
        bb3(result) {
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("diamond_cfg_merge", report.to_string());
}

/// Multi-way switch with 4 value targets + otherwise.
#[test]
fn switch_int_many_branches() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             selector: Int, result: Bool;

        bb0() {
            selector = input.load! "sel";
            switch selector [0 => bb1(), 1 => bb2(), 2 => bb3(), 3 => bb4(), _ => bb5()];
        },
        bb1() { return true; },
        bb2() { return false; },
        bb3() { return true; },
        bb4() { return false; },
        bb5() { return true; }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("switch_int_many_branches", report.to_string());
}

/// Linear `goto` chain passing block parameters across three blocks in one Postgres island.
#[test]
fn straight_line_goto_chain() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             first: Bool, second: Bool, result: Bool;

        bb0() {
            first = input.load! "val";
            goto bb1(first);
        },
        bb1(second) {
            goto bb2(second);
        },
        bb2(result) {
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("straight_line_goto_chain", report.to_string());
}

/// `goto` crossing from a Postgres block into an interpreter block.
///
/// Entity path loads keep `bb0` on Postgres, while the closure call in `bb1` runs on the
/// interpreter and emits an island exit.
#[test]
fn island_exit_goto() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             rec: ?, temporal: ?, eid: ?, props: ?, archived: ?,
             func: [fn() -> ?], result: ?;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_eid = v_rec.entity_id: ?,
              v_temporal = v_meta.temporal_versioning: ?,
              v_archived = v_meta.archived: ?,
              v_props = vertex.properties: ?;

        bb0() {
            rec = load v_rec;
            temporal = load v_temporal;
            eid = load v_eid;
            props = load v_props;
            archived = load v_archived;
            goto bb1(rec);
        },
        bb1(result) {
            func = load callee_id;
            result = apply func;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("island_exit_goto", report.to_string());
}

/// Island exit capturing both jump-target block parameters and remaining live-out locals.
#[test]
fn island_exit_with_live_out() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             rec: ?, temporal: ?, props: ?, extra: ?,
             func: [fn() -> ?], result: ?;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_temporal = v_meta.temporal_versioning: ?,
              v_props = vertex.properties: ?;

        bb0() {
            rec = load v_rec;
            temporal = load v_temporal;
            props = load v_props;
            extra = input.load! "b";
            goto bb1(rec);
        },
        bb1(result) {
            func = load callee_id;
            result = apply func;
            return extra;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("island_exit_with_live_out", report.to_string());
}

/// Branching terminator mixing an in-island `Return` with an island exit in one `CASE` tree.
#[test]
fn island_exit_switch_int() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    // Entity path loads anchor bb0 to Postgres. bb1 returns on Postgres, and bb2 calls a closure
    // on the interpreter.
    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             rec: ?, temporal: ?, props: ?, cond: Bool, archived: Bool,
             func: [fn() -> ?], result: ?;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_temporal = v_meta.temporal_versioning: ?,
              v_archived = v_meta.archived: Bool,
              v_props = vertex.properties: ?;

        bb0() {
            rec = load v_rec;
            temporal = load v_temporal;
            props = load v_props;
            cond = input.load! "flag";
            if cond then bb1() else bb2();
        },
        bb1() {
            archived = load v_archived;
            return archived;
        },
        bb2() {
            func = load callee_id;
            result = apply func;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("island_exit_switch_int", report.to_string());
}

/// Island exit with no target arguments and no live-out locals, emitting typed empty arrays.
#[test]
fn island_exit_empty_arrays() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    // entity path loads anchor bb0 to Postgres, and bb1 uses none of its locals.
    // bb1 starts fresh with its own closure apply (Interpreter).
    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             rec: ?, temporal: ?, props: ?,
             func: [fn() -> ?], result: ?;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_temporal = v_meta.temporal_versioning: ?,
              v_props = vertex.properties: ?;

        bb0() {
            rec = load v_rec;
            temporal = load v_temporal;
            props = load v_props;
            goto bb1();
        },
        bb1() {
            func = load callee_id;
            result = apply func;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("island_exit_empty_arrays", report.to_string());
}

/// Data-only Postgres island projecting entity columns without a continuation `LATERAL`.
#[test]
fn data_island_without_lateral() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    // Light entity path accesses: solver puts everything on Interpreter, creating only a
    // Postgres Data island for the entity columns. No Postgres exec island exists.
    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: (|types| entity_types::types::entity(types, types.unknown(), None)),
             uuid: ?, func: [fn() -> ?], result: ?;
        @proj v_uuid = vertex.entity_uuid: ?;

        bb0() {
            uuid = load v_uuid;
            func = load callee_id;
            result = apply func;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);

    // no Postgres exec islands exist, only a Data island
    let filter_report = compile_filter_islands(&fixture, &heap);
    assert!(
        filter_report.islands.is_empty(),
        "expected no Postgres exec islands, but found {}",
        filter_report.islands.len(),
    );

    // The full query should still include entity columns from the Data island's provides.
    let query_report = compile_full_query(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("data_island_without_lateral", query_report.to_string());
}

/// Postgres execution island providing traversal paths alongside its continuation `LATERAL`.
#[test]
fn exec_island_provides() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    // entity path loads anchor bb0 to Postgres. bb1 reads `archived` after its closure call, on
    // the interpreter, and the Postgres island provides that path.
    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             rec: ?, temporal: ?, props: ?, extra: ?, archived: ?,
             func: [fn() -> ?], result: ?;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_temporal = v_meta.temporal_versioning: ?,
              v_archived = v_meta.archived: ?,
              v_props = vertex.properties: ?;

        bb0() {
            rec = load v_rec;
            temporal = load v_temporal;
            props = load v_props;
            extra = input.load! "b";
            goto bb1(rec);
        },
        bb1(result) {
            func = load callee_id;
            result = apply func;
            archived = load v_archived;
            return archived;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_full_query(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("exec_island_provides", report.to_string());
}

/// Property field access through `jsonb_extract_path` on `entity_editions`.
#[test]
fn property_field_equality() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             field_val: String, input_val: String, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_name = v_props.name: ?;

        bb0() {
            field_val = load v_name;
            input_val = input.load! "expected";
            result = bin.== field_val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("property_field_equality", report.to_string());
}

/// Nested property field access through `jsonb_extract_path`.
#[test]
fn nested_property_access() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: String, input_val: String, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_address = v_props.address: ?,
              v_city = v_address.city: ?;

        bb0() {
            val = load v_city;
            input_val = input.load! "expected_city";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("nested_property_access", report.to_string());
}

/// Entity creator access lowering to `entity_ids.created_by_id`.
#[test]
fn created_by_id_column_equality() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: String, input_val: String, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_created_by = v_provenance.created_by_id: ?;

        bb0() {
            val = load v_created_by;
            input_val = input.load! "creator";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("created_by_id_column_equality", report.to_string());
}

/// Draft state access: `vertex.metadata.__hack_is_draft` → `IS NOT NULL` over the
/// `entity_temporal_metadata.draft_id` column.
#[test]
fn hack_is_draft_condition() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_is_draft = v_metadata.__hack_is_draft: Bool;

        bb0() {
            result = load v_is_draft;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("hack_is_draft_condition", report.to_string());
}

/// Creation timestamp access lowering to epoch milliseconds on `entity_ids`.
#[test]
fn created_at_column_comparison() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: Int, input_val: Int, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_created_at = v_provenance.created_at_transaction_time: ?;

        bb0() {
            val = load v_created_at;
            input_val = input.load! "cutoff";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("created_at_column_comparison", report.to_string());
}

/// Edition creator access lowering to `entity_editions.created_by_id`.
#[test]
fn edition_created_by_id_column_equality() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: String, input_val: String, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_edition = v_provenance.edition: ?,
              v_created_by = v_edition.created_by_id: ?;

        bb0() {
            val = load v_created_by;
            input_val = input.load! "value";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("edition_created_by_id_column_equality", report.to_string());
}

/// Edition archiver access extracting `archivedById` from `entity_editions.provenance`.
#[test]
fn edition_archived_by_id_jsonb_equality() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: String, input_val: String, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_edition = v_provenance.edition: ?,
              v_archived_by = v_edition.archived_by_id: ?;

        bb0() {
            val = load v_archived_by;
            input_val = input.load! "value";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("edition_archived_by_id_jsonb_equality", report.to_string());
}

/// Edition draft origin access extracting `createdFromDraftId` from `entity_editions.provenance`.
#[test]
fn edition_created_from_draft_id_jsonb_equality() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: String, input_val: String, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_edition = v_provenance.edition: ?,
              v_draft = v_edition.created_from_draft_id: ?;

        bb0() {
            val = load v_draft;
            input_val = input.load! "value";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!(
        "edition_created_from_draft_id_jsonb_equality",
        report.to_string()
    );
}

/// Provided actor-type provenance lowered from the `actorType` tag on `entity_editions`.
#[test]
fn edition_provided_actor_type() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: String, input_val: String, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_edition = v_provenance.edition: ?,
              v_provided = v_edition.provided: ?,
              v_actor_type = v_provided.actor_type: ?;

        bb0() {
            val = load v_actor_type;
            input_val = input.load! "value";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("edition_provided_actor_type", report.to_string());
}

/// First-non-draft timestamp parsed from `entity_ids.provenance` into epoch milliseconds.
#[test]
fn first_non_draft_created_at_jsonb_comparison() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: Int, input_val: Int, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_first = v_provenance.first_non_draft_created_at_transaction_time: ?;

        bb0() {
            val = load v_first;
            input_val = input.load! "value";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!(
        "first_non_draft_created_at_jsonb_comparison",
        report.to_string()
    );
}

/// Deletion provenance assembled from `entity_ids` tombstone columns when non-null.
#[test]
fn deletion_tombstone_equality() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             val: (deleted_at_decision_time: Int, deleted_at_transaction_time: Int, deleted_by_id: String), input_val: (deleted_at_decision_time: Int, deleted_at_transaction_time: Int, deleted_by_id: String), result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_provenance = v_metadata.provenance: ?,
              v_deletion = v_provenance.deletion: ?;

        bb0() {
            val = load v_deletion;
            input_val = input.load! "value";
            result = bin.== val input_val;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("deletion_tombstone_equality", report.to_string());
}

/// Link endpoint access joining `entity_has_left_entity` with a `LEFT OUTER JOIN`.
#[test]
fn left_entity_filter() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             left_uuid: String, input_id: String, result: Bool;
        @proj v_link = vertex.link_data: ?,
              v_left = v_link.left_entity_id: ?,
              v_left_uuid = v_left.entity_uuid: ?;

        bb0() {
            left_uuid = load v_left_uuid;
            input_id = input.load! "id";
            result = bin.== left_uuid input_id;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_full_query(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("left_entity_filter", report.to_string());
}

/// Tuple aggregate followed by `.0` numeric field projection through `jsonb_extract_path`.
#[test]
fn field_index_projection() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             tup: (Int, Int), result: Int;
        @proj first = tup.0: Int;

        bb0() {
            tup = tuple 10, 20;
            result = load first;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("field_index_projection", report.to_string());
}

/// Struct field access using `ProjectionKind::FieldByName` through `jsonb_extract_path`.
#[test]
fn field_by_name_projection() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             point: (x: Int, y: Int), result: Int;
        @proj x_field = point.x: Int;

        bb0() {
            point = struct x: 10, y: 20;
            result = load x_field;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("field_by_name_projection", report.to_string());
}

/// Dynamic index projection lowering `ProjectionKind::Index` through `JsonObjectKey::coerce`.
#[test]
fn dynamic_index_projection() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let mut builder = BodyBuilder::new(&interner);
    let types = TypeBuilder::synthetic(&env);

    let int_ty = types.integer();
    let unknown_ty = types.unknown();
    let entity_ty = types.opaque(
        sym::path::graph::types::knowledge::entity::Entity,
        unknown_ty,
    );
    let unit_ty = types.tuple([] as [TypeId; 0]);
    let list_ty = types.list(int_ty);

    let _env_local = builder.local("env", unit_ty);
    let _vertex = builder.local("vertex", entity_ty);
    let list = builder.local("list", list_ty);
    let idx = builder.local("idx", int_ty);
    let result = builder.local("result", int_ty);

    // list[idx] index projection
    let list_at_idx = builder.place(|place| place.from(list).index(idx.local, int_ty));

    let bb0 = builder.reserve_block([]);

    builder
        .build_block(bb0)
        .assign_place(list, |rvalue| {
            let elems = [
                rvalue.const_int(10),
                rvalue.const_int(20),
                rvalue.const_int(30),
            ];
            rvalue.list(elems)
        })
        .assign_place(idx, |rvalue| {
            rvalue.input(InputOp::Load { required: true }, "index")
        })
        .assign_place(result, |rvalue| rvalue.load(list_at_idx))
        .ret(result);

    let mut body = builder.finish(2, int_ty);
    body.source = Source::GraphReadFilter(hashql_hir::node::HirId::PLACEHOLDER);
    body.id = DefId::new(0);

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("dynamic_index_projection", report.to_string());
}

/// Unary negation on integer inputs through `Numeric::coerce`.
#[test]
fn unary_neg() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Int, result: Int;

        bb0() {
            x = input.load! "val";
            result = un.neg x;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("unary_neg", report.to_string());
}

/// Boolean negation on `UnOp::BitNot` through `Bool::coerce`.
#[test]
fn unary_not() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Bool, result: Bool;

        bb0() {
            x = input.load! "val";
            result = un.~ x;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("unary_not", report.to_string());
}

/// Binary subtraction on integer inputs through `Numeric::coerce`.
#[test]
fn binary_sub_numeric_cast() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Int, y: Int, result: Int;

        bb0() {
            x = input.load! "a";
            y = input.load! "b";
            result = bin.- x y;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("binary_sub_numeric_cast", report.to_string());
}

/// Integer `UnOp::BitNot` on `jsonb` inputs through two's-complement `numeric` negation.
#[test]
fn unary_bitnot() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Int, result: Int;

        bb0() {
            x = input.load! "val";
            result = un.~ x;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("unary_bitnot", report.to_string());
}

/// Temporal decision-time range decomposed into epoch-millisecond start and end bounds.
#[test]
fn temporal_decision_time_interval() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);

    // the record id and property loads anchor bb0 to Postgres, and the interval leaves the island
    // as the argument of bb1.
    let body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             rec: ?, props: ?, decision: ?, func: [fn() -> ?], result: ?;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_temporal = v_meta.temporal_versioning: ?,
              v_decision = v_temporal.decision_time: ?,
              v_props = vertex.properties: ?;

        bb0() {
            rec = load v_rec;
            props = load v_props;
            decision = load v_decision;
            goto bb1(decision);
        },
        bb1(result) {
            func = load callee_id;
            result = apply func;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("temporal_decision_time_interval", report.to_string());
}

/// Integer `BinOp::BitAnd` through `BitwiseInt8::coerce`.
#[test]
fn binary_bitand_bigint_cast() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Int, y: Int, result: Int;

        bb0() {
            x = input.load! "a";
            y = input.load! "b";
            result = bin.& x y;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("binary_bitand_bigint_cast", report.to_string());
}

/// Boolean `BinOp::BitAnd` through `Bool::coerce` and `Simplifier::conjunction`.
#[test]
fn binary_bitand_boolean_and() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Bool, y: Bool, result: Bool;

        bb0() {
            x = input.load! "a";
            y = input.load! "b";
            result = bin.& x y;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("binary_bitand_boolean_and", report.to_string());
}

/// Integer `BinOp::BitOr` through `BitwiseInt8::coerce`.
#[test]
fn binary_bitor_bigint_cast() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Int {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Int, y: Int, result: Int;

        bb0() {
            x = input.load! "a";
            y = input.load! "b";
            result = bin.| x y;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("binary_bitor_bigint_cast", report.to_string());
}

/// Boolean `BinOp::BitOr` through `Bool::coerce` and `Simplifier::disjunction`.
#[test]
fn binary_bitor_boolean_or() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             x: Bool, y: Bool, result: Bool;

        bb0() {
            x = input.load! "a";
            y = input.load! "b";
            result = bin.| x y;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let report = compile_filter_islands(&fixture, &heap);

    let settings = snapshot_settings();
    let _guard = settings.bind_to_scope();
    assert_snapshot!("binary_bitor_boolean_or", report.to_string());
}

fn compile_single_island_sql<'heap>(
    fixture: &CompilationFixture<'heap>,
    heap: &'heap Heap,
) -> String {
    let mut scratch = Scratch::new();
    let def = fixture.def();

    let context = CodeGenerationContext::new_in(
        &fixture.env,
        &fixture.interner,
        &fixture.bodies,
        &fixture.execution,
        heap,
        scratch.as_mut_scope(),
    );

    let body = &fixture.bodies[def];
    let residual = fixture.execution[def]
        .as_ref()
        .expect("residual should exist");

    let (_, island) = residual
        .islands
        .find(TargetId::Postgres)
        .find(|(_, node)| matches!(node.kind(), IslandKind::Exec(_)))
        .expect("expected a Postgres exec island");

    let mut db = DatabaseContext::new_in(heap);
    let mut compiler = GraphReadFilterCompiler::new(&context, body, Local::ENV, Global);
    let expression = compiled_expression(compiler.compile_body(&mut db, island));
    let diagnostics = compiler.into_diagnostics();
    assert!(
        diagnostics.is_empty(),
        "unexpected diagnostics from filter compilation"
    );

    SIMPLIFIER
        .simplify_expression(expression)
        .transpile_to_string()
}

#[test]
fn uuid_equality_canonical() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let canonical_uuid = Operand::Constant(Constant::Primitive(value::Primitive::String(
        value::String::new(heap.alloc_symbol("550e8400-e29b-41d4-a716-446655440000")),
    )));
    let canonical_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             web_id: String, target: String, result: Bool;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_eid = v_rec.entity_id: ?,
              v_web = v_eid.web_id: String;

        bb0() {
            web_id = load v_web;
            target = load canonical_uuid;
            result = bin.== web_id target;
            return result;
        }
    });

    let canonical_fixture = CompilationFixture::new(&heap, env, canonical_body);
    let canonical_sql = compile_single_island_sql(&canonical_fixture, &heap);
    assert!(
        canonical_sql.contains(r#""entity_temporal_metadata_0_0_0"."web_id" = (($1::text)::uuid)"#),
        "expected bare SARGable uuid column equality, got: {canonical_sql}"
    );
    assert!(
        !canonical_sql.contains("to_jsonb(") && !canonical_sql.contains("pg_input_is_valid("),
        "canonical uuid equality must avoid to_jsonb and runtime parsing, got: {canonical_sql}"
    );
}

#[test]
fn uuid_equality_non_canonical() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);
    let non_canonical_uuid = Operand::Constant(Constant::Primitive(value::Primitive::String(
        value::String::new(heap.alloc_symbol("550E8400-E29B-41D4-A716-446655440000")),
    )));
    let non_canonical_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             web_id: String, target: String, result: Bool;
        @proj v_meta = vertex.metadata: ?,
              v_rec = v_meta.record_id: ?,
              v_eid = v_rec.entity_id: ?,
              v_web = v_eid.web_id: String;

        bb0() {
            web_id = load v_web;
            target = load non_canonical_uuid;
            result = bin.== web_id target;
            return result;
        }
    });

    let non_canonical_fixture = CompilationFixture::new(&heap, env, non_canonical_body);
    let non_canonical_sql = compile_single_island_sql(&non_canonical_fixture, &heap);
    assert!(
        non_canonical_sql.contains("pg_input_is_valid(($1::text), 'uuid')"),
        "non-canonical uuid parameter must check canonical uuid round-trip, got: \
         {non_canonical_sql}"
    );
}

#[test]
fn not_equal_type_mismatch() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             archived: Bool, expected: Bool, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool;

        bb0() {
            archived = load v_archived;
            expected = input.load! "expected";
            result = bin.!= archived expected;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains("WHEN ($1::jsonb) IS NULL THEN NULL"),
        "expected NULL guard preserving SQL NULL propagation, got: {sql}"
    );
    assert!(
        sql.contains(", TRUE)"),
        "expected present non-boolean mismatch to coalesce inequality to TRUE, got: {sql}"
    );
}

#[test]
fn ordering_text_collation() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let text_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             left: String, right: String, result: Bool;

        bb0() {
            left = input.load! "left";
            right = input.load! "right";
            result = bin.< left right;
            return result;
        }
    });

    let text_fixture = CompilationFixture::new(&heap, env, text_body);
    let text_sql = compile_single_island_sql(&text_fixture, &heap);
    assert!(
        text_sql.contains(r#"COLLATE "C""#),
        "expected C collation for string ordering, got: {text_sql}"
    );
}

#[test]
fn ordering_jsonb_scalars() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);
    let unknown_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             left: ?, right: ?, result: Bool;

        bb0() {
            left = input.load! "left";
            right = input.load! "right";
            result = bin.< left right;
            return result;
        }
    });

    let unknown_fixture = CompilationFixture::new(&heap, env, unknown_body);
    let unknown_sql = compile_single_island_sql(&unknown_fixture, &heap);
    assert!(
        unknown_sql.contains("jsonb_typeof(($1::jsonb)) = 'number'::text")
            && unknown_sql.contains("jsonb_typeof(($1::jsonb)) = 'string'::text")
            && unknown_sql.contains("jsonb_typeof(($1::jsonb)) = 'boolean'::text"),
        "expected scalar-only JSONB ordering dispatch, got: {unknown_sql}"
    );
}

#[test]
fn unary_bitnot_wide_int() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let wide_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             value: Int, inverted: Int, result: Bool;

        bb0() {
            value = load 0x8000_0000_0000_0000_i128;
            inverted = un.~ value;
            result = bin.< inverted 0;
            return result;
        }
    });

    let wide_fixture = CompilationFixture::new(&heap, env, wide_body);
    let wide_sql = compile_single_island_sql(&wide_fixture, &heap);
    assert!(
        wide_sql.contains("$1::numeric") && wide_sql.contains("- 1"),
        "expected numeric parameter and two's-complement -x - 1, got: {wide_sql}"
    );
}

#[test]
fn unary_bitnot_dynamic_jsonb() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);
    let dynamic_body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             value: ?, result: ?;

        bb0() {
            value = input.load! "value";
            result = un.~ value;
            return result;
        }
    });

    let dynamic_fixture = CompilationFixture::new(&heap, env, dynamic_body);
    let dynamic_sql = compile_single_island_sql(&dynamic_fixture, &heap);
    assert!(
        dynamic_sql.contains("jsonb_typeof(($1::jsonb)) = 'boolean'::text")
            && dynamic_sql.contains("jsonb_typeof(($1::jsonb)) = 'number'::text")
            && dynamic_sql.contains("floor("),
        "expected runtime jsonb BitNot dispatch for booleans and integral numbers, got: \
         {dynamic_sql}"
    );
}

#[test]
fn binary_bitand_dynamic_jsonb() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);
    let dynamic_body = body!(interner, env; [graph::read::filter]@0/2 -> ? {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             left: ?, right: ?, result: ?;

        bb0() {
            left = input.load! "left";
            right = input.load! "right";
            result = bin.& left right;
            return result;
        }
    });

    let dynamic_fixture = CompilationFixture::new(&heap, env, dynamic_body);
    let dynamic_sql = compile_single_island_sql(&dynamic_fixture, &heap);
    assert!(
        dynamic_sql.contains("jsonb_typeof(($1::jsonb)) = 'boolean'::text")
            && dynamic_sql.contains("jsonb_typeof(($1::jsonb)) = 'number'::text")
            && dynamic_sql.contains('&'),
        "expected runtime jsonb BitAnd dispatch, got: {dynamic_sql}"
    );
}

#[test]
fn arithmetic_float8_domain() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let float_literal = Operand::Constant(Constant::Primitive(value::Primitive::Float(
        value::Float::new_unchecked(heap.alloc_symbol("1.5")),
    )));
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             confidence: ?, offset: ?, sum: ?, threshold: ?, result: Bool;
        @proj v_meta = vertex.metadata: ?,
              v_conf = v_meta.confidence: ?;

        bb0() {
            confidence = load v_conf;
            offset = load float_literal;
            sum = bin.+ confidence offset;
            threshold = load float_literal;
            result = bin.> sum threshold;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains(r#""entity_editions_0_0_1"."confidence" + ($1::float8)"#),
        "expected float8 addition without numeric cast on float8 column, got: {sql}"
    );
}

#[test]
fn switch_int_negative_target() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             selector: Int;

        bb0() {
            selector = input.load! "selector";
            // `u128::MAX` is two's-complement `-1_i128`.
            switch selector [0xFFFF_FFFF_FFFF_FFFF_FFFF_FFFF_FFFF_FFFF => bb1(), _ => bb2()];
        },
        bb1() {
            return true;
        },
        bb2() {
            return false;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains("= (-1)"),
        "expected signed negative i128 switch target (-1), got: {sql}"
    );
}

#[test]
fn terminator_unreachable() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             selector: Int;

        bb0() {
            selector = input.load! "selector";
            switch selector [1 => bb1(), _ => bb2()];
        },
        bb1() {
            return true;
        },
        bb2() {
            unreachable;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains("ELSE FALSE") && !sql.contains("::continuation"),
        "expected unreachable terminator to lower to FALSE in pure-filter predicate, got: {sql}"
    );
}

#[test]
fn empty_tuple_json_null() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             unit_value: (), prop: ?, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_field = v_props.flag: ?;

        bb0() {
            unit_value = tuple();
            prop = load v_field;
            result = bin.== prop unit_value;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains("'null'::jsonb"),
        "expected empty tuple to emit 'null'::jsonb, got: {sql}"
    );
}

#[test]
fn null_literal_json_null() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let null_literal = Operand::Constant(Constant::Primitive(value::Primitive::Null));
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             null_value: Null, prop: ?, result: Bool;
        @proj v_props = vertex.properties: ?,
              v_field = v_props.flag: ?;

        bb0() {
            null_value = load null_literal;
            prop = load v_field;
            result = bin.== prop null_value;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains("'null'::jsonb"),
        "expected null literal to emit 'null'::jsonb, got: {sql}"
    );
}

fn compile_prepared_query<'heap>(
    fixture: &CompilationFixture<'heap>,
    heap: &'heap Heap,
) -> PreparedQuery<'heap, &'heap Heap> {
    let mut scratch = Scratch::new();
    let def = fixture.def();

    let mut context = CodeGenerationContext::new_in(
        &fixture.env,
        &fixture.interner,
        &fixture.bodies,
        &fixture.execution,
        heap,
        scratch.as_mut_scope(),
    );

    let mut filters = heap::Vec::new_in(heap);
    filters.push(GraphReadBody::Filter(def, Local::ENV));

    let read = GraphRead {
        head: GraphReadHead::Entity {
            axis: Operand::Place(Place::local(Local::ENV)),
        },
        body: filters,
        tail: GraphReadTail::Collect,
        target: BasicBlockId::START,
    };

    let prepared = {
        let mut compiler = PostgresCompiler::new_in(&mut context, scratch.as_mut_scope());
        compiler.compile_graph_read(&read)
    };

    assert!(
        context.diagnostics.is_empty(),
        "unexpected diagnostics from full compilation",
    );

    prepared
}

#[test]
fn pure_filter_where_inlined() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let canonical_uuid = Operand::Constant(Constant::Primitive(value::Primitive::String(
        value::String::new(heap.alloc_symbol("550e8400-e29b-41d4-a716-446655440000")),
    )));
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             web_id: String, target: String, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_record = v_metadata.record_id: ?,
              v_entity_id = v_record.entity_id: ?,
              v_web_id = v_entity_id.web_id: String;

        bb0() {
            web_id = load v_web_id;
            target = load canonical_uuid;
            result = bin.== web_id target;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let prepared = compile_prepared_query(&fixture, &heap);
    let sql = prepared.transpile().to_string();

    assert!(!prepared.has_continuations());
    assert!(
        !sql.contains("LATERAL"),
        "pure-filter query must not emit CROSS JOIN LATERAL, got: {sql}"
    );
    assert!(
        !sql.contains("::continuation"),
        "pure-filter query must not emit continuation composites, got: {sql}"
    );
    assert!(
        !sql.contains("COALESCE("),
        "pure-filter query must not wrap WHERE predicate in COALESCE, got: {sql}"
    );
    assert!(
        sql.contains(r#""entity_temporal_metadata_0_0_0"."web_id" = (($3::text)::uuid)"#),
        "expected bare SARGable web_id equality in WHERE, got: {sql}"
    );
}

#[test]
fn pruned_island_exit_inlined_to_where() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             record: ?, condition: Bool, archived: Bool, function: [fn() -> Bool], result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_record = v_metadata.record_id: ?,
              v_archived = v_metadata.archived: Bool;

        bb0() {
            record = load v_record;
            condition = bin.== 1 1;
            if condition then bb1() else bb2();
        },
        bb1() {
            archived = load v_archived;
            return archived;
        },
        bb2() {
            function = load callee_id;
            result = apply function;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let prepared = compile_prepared_query(&fixture, &heap);
    let sql = prepared.transpile().to_string();

    assert!(!prepared.has_continuations());
    assert!(
        !sql.contains("continuation"),
        "statically pruned exit arm should collapse to an inlined WHERE predicate without \
         continuation subquery, got: {sql}"
    );
    assert!(
        sql.contains(r#"AND ("entity_editions_0_0_1"."archived")"#),
        "expected surviving return arm inlined directly into WHERE, got: {sql}"
    );
}

#[test]
fn switch_int_boolean_disjunction() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let or_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             archived: Bool, read_only: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool,
              v_read_only = v_metadata.read_only: Bool;

        bb0() {
            archived = load v_archived;
            if archived then bb1() else bb2();
        },
        bb1() {
            return true;
        },
        bb2() {
            read_only = load v_read_only;
            return read_only;
        }
    });

    let or_fixture = CompilationFixture::new(&heap, env, or_body);
    let or_sql = compile_single_island_sql(&or_fixture, &heap);
    assert!(
        or_sql.contains(" OR ") && !or_sql.contains("CASE") && !or_sql.contains("::continuation"),
        "expected Kleene 3VL OR disjunction without CASE or continuation, got: {or_sql}"
    );
}

#[test]
fn filter_distributive_factoring() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let factored_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             archived: Bool, read_only: Bool, disjunction: Bool, negated: Bool, result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool,
              v_read_only = v_metadata.read_only: Bool;

        bb0() {
            archived = load v_archived;
            read_only = load v_read_only;
            disjunction = bin.| archived read_only;
            negated = un.~ archived;
            result = bin.& disjunction negated;
            return result;
        }
    });

    let factored_fixture = CompilationFixture::new(&heap, env, factored_body);
    let factored_sql = compile_single_island_sql(&factored_fixture, &heap);
    assert_eq!(
        factored_sql,
        r#"("entity_ids_0_0_2"."read_only") AND (NOT("entity_editions_0_0_1"."archived"))"#,
        "expected (archived OR read_only) AND NOT archived to factor cleanly"
    );
}

#[test]
fn switch_int_null_diamond_negation() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    // Diamond merging a nullable boolean input with `false`, followed by boolean negation at the
    // join block. Negating a SQL `NULL` operand must stay `NULL` (rejecting in `WHERE`) rather
    // than coalescing to `FALSE` before negation and flipping to `TRUE`.
    let diamond_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             archived: Bool, candidate: Bool, merged: Bool, negated: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool;

        bb0() {
            archived = load v_archived;
            if archived then bb1() else bb2();
        },
        bb1() {
            candidate = input.load! "candidate";
            goto bb3(candidate);
        },
        bb2() {
            goto bb3(false);
        },
        bb3(merged) {
            negated = un.~ merged;
            return negated;
        }
    });

    let diamond_fixture = CompilationFixture::new(&heap, env, diamond_body);
    let diamond_sql = compile_single_island_sql(&diamond_fixture, &heap);
    assert!(
        !diamond_sql.contains("COALESCE("),
        "diamond negation must preserve 3VL NULL instead of coalescing before NOT, got: \
         {diamond_sql}"
    );
    assert!(
        diamond_sql.contains(r#"NOT("entity_editions_0_0_1"."archived")"#)
            && diamond_sql.contains("NOT(CASE WHEN jsonb_typeof(($1::jsonb)) = 'boolean'"),
        "expected NOT(archived) OR NOT(Bool::coerce($1)), got: {diamond_sql}"
    );
}

#[test]
fn switch_int_null_otherwise_true() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    // Nullable integer `SwitchInt` with an `otherwise => Return(true)` arm guards `IS NULL` to
    // `FALSE` before `ELSE TRUE` so non-integer or `NULL` inputs do not evaluate to `TRUE`.
    let integer_switch_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             selector: Int;

        bb0() {
            selector = input.load! "selector";
            switch selector [1 => bb1(), _ => bb2()];
        },
        bb1() {
            return false;
        },
        bb2() {
            return true;
        }
    });

    let integer_switch_fixture = CompilationFixture::new(&heap, env, integer_switch_body);
    let integer_switch_sql = compile_single_island_sql(&integer_switch_fixture, &heap);
    assert!(
        integer_switch_sql.contains("IS NULL THEN FALSE")
            && integer_switch_sql.contains("ELSE TRUE"),
        "expected explicit IS NULL THEN FALSE guard before ELSE TRUE, got: {integer_switch_sql}"
    );
}

#[test]
fn switch_int_hybrid_bool() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);
    let boolean_hybrid_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             record: ?, temporal: ?, properties: ?, condition: Bool,
             function: [fn() -> Bool], result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_record = v_metadata.record_id: ?,
              v_temporal = v_metadata.temporal_versioning: ?,
              v_properties = vertex.properties: ?;

        bb0() {
            record = load v_record;
            temporal = load v_temporal;
            properties = load v_properties;
            condition = input.load! "flag";
            if condition then bb1() else bb2();
        },
        bb1() {
            return true;
        },
        bb2() {
            function = load callee_id;
            result = apply function;
            return result;
        }
    });

    let boolean_fixture = CompilationFixture::new(&heap, env, boolean_hybrid_body);
    let boolean_prepared = compile_prepared_query(&boolean_fixture, &heap);
    let boolean_sql = boolean_prepared.transpile().to_string();

    assert!(boolean_prepared.has_continuations());
    assert_eq!(
        boolean_sql.matches("::continuation").count(),
        1,
        "expected a single lifted ROW(...)::continuation outside CASE, got: {boolean_sql}"
    );
    assert!(
        boolean_sql.contains(")::bool) END) THEN 2") && !boolean_sql.contains("ELSE 2"),
        "expected block exit arm guarded by explicit NOT(condition) without ELSE 2 fallback, got: \
         {boolean_sql}"
    );
    assert!(
        boolean_sql.contains("THEN TRUE") && boolean_sql.contains("ELSE FALSE"),
        "expected filter projection to keep TRUE on then-arm and reject NULL/non-boolean \
         discriminant with ELSE FALSE, got: {boolean_sql}"
    );
}

#[test]
fn switch_int_hybrid_int() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    // Nullable integer `SwitchInt` with an `otherwise` `IslandExit` arm guards `IS NULL` to reject
    // in Postgres rather than exiting to the interpreter.
    let callee_id = DefId::new(99);
    let integer_hybrid_body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             record: ?, temporal: ?, properties: ?, selector: Int,
             function: [fn() -> Bool], result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_record = v_metadata.record_id: ?,
              v_temporal = v_metadata.temporal_versioning: ?,
              v_properties = vertex.properties: ?;

        bb0() {
            record = load v_record;
            temporal = load v_temporal;
            properties = load v_properties;
            selector = input.load! "selector";
            switch selector [1 => bb1(), _ => bb2()];
        },
        bb1() {
            return true;
        },
        bb2() {
            function = load callee_id;
            result = apply function;
            return result;
        }
    });

    let integer_fixture = CompilationFixture::new(&heap, env, integer_hybrid_body);
    let integer_prepared = compile_prepared_query(&integer_fixture, &heap);
    let integer_sql = integer_prepared.transpile().to_string();

    assert!(integer_prepared.has_continuations());
    assert!(
        integer_sql.contains("IS NULL THEN FALSE")
            && integer_sql.contains("IS NULL THEN NULL")
            && integer_sql.contains("= 1 THEN NULL ELSE 2 END"),
        "expected nullable integer discriminant with otherwise IslandExit to reject NULL and map \
         NULL discriminant block to NULL before ELSE 2, got: {integer_sql}"
    );
}

#[test]
fn switch_int_static_null_disjunction() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let null_literal = Operand::Constant(Constant::Primitive(value::Primitive::Null));
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             condition: Bool, archived: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool;

        bb0() {
            condition = load null_literal;
            if condition then bb1() else bb2();
        },
        bb1() {
            return true;
        },
        bb2() {
            archived = load v_archived;
            return archived;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert_eq!(
        sql, r#"(((NULL::bool)) OR ("entity_editions_0_0_1"."archived"))"#,
        "expected static NULL boolean discriminant with Return(true) arm to preserve Kleene 3VL OR"
    );
}

#[test]
fn switch_int_static_null_conjunction() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let null_literal = Operand::Constant(Constant::Primitive(value::Primitive::Null));
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             condition: Bool, archived: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool;

        bb0() {
            condition = load null_literal;
            if condition then bb1() else bb2();
        },
        bb1() {
            archived = load v_archived;
            return archived;
        },
        bb2() {
            return false;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert_eq!(
        sql, r#"((NULL::bool)) AND ("entity_editions_0_0_1"."archived")"#,
        "expected static NULL boolean discriminant with Return(false) arm to preserve Kleene 3VL \
         AND"
    );
}

#[test]
fn switch_int_static_null_diamond_negation() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let null_literal = Operand::Constant(Constant::Primitive(value::Primitive::Null));
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             condition: Bool, archived: Bool, merged: Bool, negated: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool;

        bb0() {
            condition = load null_literal;
            if condition then bb1() else bb2();
        },
        bb1() {
            archived = load v_archived;
            goto bb3(archived);
        },
        bb2() {
            goto bb3(false);
        },
        bb3(merged) {
            negated = un.~ merged;
            return negated;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert_eq!(
        sql, r#"(((NULL::bool)) OR (NOT("entity_editions_0_0_1"."archived")))"#,
        "expected negated diamond over static NULL discriminant to match runtime 3VL NULL OR \
         NOT(archived)"
    );
}

#[test]
fn switch_int_bool_non_boolean_targets() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             archived: Bool, read_only: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_archived = v_metadata.archived: Bool,
              v_read_only = v_metadata.read_only: Bool;

        bb0() {
            archived = load v_archived;
            switch archived [0 => bb1(), 2 => bb2(), _ => bb3()];
        },
        bb1() {
            return true;
        },
        bb2() {
            return false;
        },
        bb3() {
            read_only = load v_read_only;
            return read_only;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains(r#"(("entity_editions_0_0_1"."archived"::int4)::numeric) = 0"#)
            && sql.contains(r#"ELSE "entity_ids_0_0_2"."read_only""#),
        "expected native Bool discriminant with non-boolean targets to coerce via BitwiseNumeric \
         rather than collapsing to FALSE, got: {sql}"
    );
}

#[test]
fn switch_int_bool_constant_non_boolean_targets() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             condition: Bool, read_only: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_read_only = v_metadata.read_only: Bool;

        bb0() {
            condition = load true;
            switch condition [0 => bb1(), 2 => bb2(), _ => bb3()];
        },
        bb1() {
            return false;
        },
        bb2() {
            return false;
        },
        bb3() {
            read_only = load v_read_only;
            return read_only;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert_eq!(
        sql, r#""entity_ids_0_0_1"."read_only""#,
        "expected constant true discriminant with [0, 2, _] targets to fold directly to otherwise"
    );
}

#[test]
fn switch_int_bool_empty_values_return_true() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             condition: Bool;

        bb0() {
            condition = input.load! "flag";
            switch condition [_ => bb1()];
        },
        bb1() {
            return true;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let sql = compile_single_island_sql(&fixture, &heap);
    assert!(
        sql.contains("IS NOT NULL THEN TRUE"),
        "expected 0-value-arm boolean SwitchInt with nullable discriminant to guard IS NOT NULL \
         before returning TRUE, got: {sql}"
    );
}

#[test]
fn switch_int_bool_empty_values_hybrid() {
    let heap = Heap::new();
    let interner = Interner::new(&heap);
    let env = Environment::new(&heap);

    let callee_id = DefId::new(99);
    let body = body!(interner, env; [graph::read::filter]@0/2 -> Bool {
        decl env: (), vertex: [Opaque sym::path::graph::types::knowledge::entity::Entity; ?],
             record: ?, condition: Bool, function: [fn() -> Bool], result: Bool;
        @proj v_metadata = vertex.metadata: ?,
              v_record = v_metadata.record_id: ?;

        bb0() {
            record = load v_record;
            condition = input.load! "flag";
            switch condition [_ => bb1()];
        },
        bb1() {
            function = load callee_id;
            result = apply function;
            return result;
        }
    });

    let fixture = CompilationFixture::new(&heap, env, body);
    let prepared = compile_prepared_query(&fixture, &heap);
    let sql = prepared.transpile().to_string();

    assert!(prepared.has_continuations());
    assert!(
        sql.contains("IS NOT NULL THEN 1") && !sql.contains("ELSE 1"),
        "expected 0-value-arm boolean SwitchInt with nullable discriminant to guard IslandExit \
         with IS NOT NULL rather than unconditional block 1, got: {sql}"
    );
    assert!(
        sql.contains("IS NOT NULL THEN (NULL::bool) ELSE FALSE"),
        "expected NULL/non-boolean discriminant to reject with ELSE FALSE, got: {sql}"
    );
}
