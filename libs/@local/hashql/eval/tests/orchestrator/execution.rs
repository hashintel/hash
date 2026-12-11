use core::mem;

use hashql_compiletest::pipeline::Pipeline;
use hashql_core::{
    heap::{Heap, ResetAllocator as _},
    span::SpanId,
};
use hashql_diagnostics::{Diagnostic, diagnostic::BoxedDiagnostic};
use hashql_eval::{
    context::{CodeExecutionContext, CodeGenerationContext},
    orchestrator::{AppendEventLog, Event, Orchestrator},
    postgres::{EntityFields, PostgresCompiler},
};
use hashql_mir::{
    body::Body,
    def::{DefId, DefIdSlice, DefIdVec},
    interpret::{Inputs, value::Value},
};
use tokio::runtime;
use tokio_postgres::Client;

/// Intermediate state after parsing and lowering a J-Expr query.
///
/// Holds the MIR artifacts needed to build typed inputs (via the decoder
/// and the environment) before proceeding to execution.
pub(crate) struct Lowered<'heap> {
    pub interner: hashql_mir::intern::Interner<'heap>,
    pub entry: DefId,
    pub bodies: DefIdVec<Body<'heap>>,
}

/// Parses and lowers J-Expr source, returning MIR artifacts.
///
/// After this call the pipeline's environment contains all types referenced
/// by the query, so the caller can use the decoder to construct typed input
/// values before calling [`run`].
///
/// # Errors
///
/// Returns a diagnostic on parse or lowering failure.
pub(crate) fn lower<'heap>(
    pipeline: &mut Pipeline<'heap>,
    source: impl AsRef<str>,
) -> Result<Lowered<'heap>, BoxedDiagnostic<'static, SpanId>> {
    let ast = pipeline.parse(source)?;
    let (interner, entry, bodies) = pipeline.lower(ast)?;

    Ok(Lowered {
        interner,
        entry,
        bodies,
    })
}

/// Transforms, analyzes, and executes a lowered query.
///
/// The caller provides pre-built inputs (constructed after lowering so that
/// the type environment is available for decoding).
///
/// # Errors
///
/// Returns a diagnostic on transform, analysis, or execution failure.
pub(crate) fn run<'heap>(
    pipeline: &mut Pipeline<'heap>,

    runtime: &runtime::Runtime,
    client: &Client,

    inputs: &Inputs<'heap, &'heap Heap>,
    entity_fields: EntityFields,

    mut lowered: Lowered<'heap>,
) -> Result<(Value<'heap, &'heap Heap>, Vec<Event>), BoxedDiagnostic<'static, SpanId>> {
    run_impl(
        pipeline,
        runtime,
        client,
        inputs,
        entity_fields,
        Program {
            interner: lowered.interner,
            entry: lowered.entry,
            bodies: &mut lowered.bodies,
        },
    )
}

/// Executes a pre-built MIR program.
///
/// Used by programmatic tests that construct bodies directly via the `body!`
/// macro instead of parsing J-Expr source.
///
/// # Errors
///
/// Returns a diagnostic on transform, analysis, or execution failure.
pub(crate) fn execute<'heap>(
    pipeline: &mut Pipeline<'heap>,

    runtime: &runtime::Runtime,
    client: &Client,

    inputs: &Inputs<'heap, &'heap Heap>,

    interner: hashql_mir::intern::Interner<'heap>,
    entry: DefId,
    bodies: &mut DefIdSlice<Body<'heap>>,
) -> Result<(Value<'heap, &'heap Heap>, Vec<Event>), BoxedDiagnostic<'static, SpanId>> {
    run_impl(
        pipeline,
        runtime,
        client,
        inputs,
        EntityFields::Accessed,
        Program {
            interner,
            entry,
            bodies,
        },
    )
}

struct PostgresClient<'client>(&'client Client);
impl AsRef<Client> for PostgresClient<'_> {
    fn as_ref(&self) -> &Client {
        self.0
    }
}

struct Program<'bodies, 'heap> {
    interner: hashql_mir::intern::Interner<'heap>,
    entry: DefId,
    bodies: &'bodies mut DefIdSlice<Body<'heap>>,
}

fn run_impl<'heap>(
    pipeline: &mut Pipeline<'heap>,

    runtime: &runtime::Runtime,
    client: &Client,

    inputs: &Inputs<'heap, &'heap Heap>,
    entity_fields: EntityFields,

    Program {
        interner,
        entry,
        bodies,
    }: Program<'_, 'heap>,
) -> Result<(Value<'heap, &'heap Heap>, Vec<Event>), BoxedDiagnostic<'static, SpanId>> {
    pipeline.transform(&interner, bodies)?;
    let analysis = pipeline.prepare(&interner, bodies)?;

    let interner = interner.into();
    let mut context = CodeGenerationContext::new_in(
        &pipeline.env,
        &interner,
        bodies,
        &analysis,
        pipeline.heap,
        pipeline.scratch.as_mut_scope(),
    );
    let mut postgres = PostgresCompiler::new_in(&mut context, pipeline.scratch.as_mut_scope())
        .with_entity_fields(entity_fields);
    let queries = postgres.compile();
    pipeline.scratch.reset();

    let diagnostics = mem::take(&mut context.diagnostics);
    pipeline.diagnostics.append(&mut diagnostics.boxed());

    let event_log = AppendEventLog::new();
    let context = CodeExecutionContext::from(context);
    let orchestrator =
        Orchestrator::new(PostgresClient(client), &queries, &context).with_event_log(&event_log);

    let value = runtime
        .block_on(orchestrator.run_in(inputs, entry, [], pipeline.heap))
        .map_err(Diagnostic::generalize)
        .map_err(Diagnostic::boxed)?;

    Ok((value, event_log.take()))
}
