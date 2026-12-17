#![feature(allocator_ext, core_io)]
extern crate alloc;

use alloc::sync::Arc;
use core::{
    hash::{Hash as _, Hasher as _},
    time::Duration,
};
use std::{
    hash::DefaultHasher,
    sync::LazyLock,
    time::{Instant, UNIX_EPOCH},
};

use error_stack::{Report, ResultExt as _};
use hash_graph_audit::{Internal, StoreContext};
use hash_graph_postgres_store::store::{
    AsClient as _, NoTransaction, PostgresStore, PostgresStoreSettings,
};
use hashql_compiletest::pipeline::Pipeline;
use hashql_core::heap::Heap;
use testcontainers::{ImageExt as _, ReuseDirective, runners::AsyncRunner as _};
use testcontainers_modules::postgres::Postgres;
use tokio::runtime::{self, Runtime};
use tokio_postgres::{Client, NoTls};

mod directives;
mod discover;
mod error;
mod execution;
mod inputs;
mod output;
mod programmatic;
mod seed;

use self::{
    directives::{AxisDirectives, parse_directives},
    discover::{
        ProgrammaticBuilder, ProgrammaticTest, TestSource, discover_jexpr_tests,
        discover_programmatic_tests, test_ui_dir,
    },
    error::{SetupError, TestError},
    inputs::build_inputs,
    output::{compare_or_bless, render_failure, render_success},
    seed::SeededEntities,
};

/// The one container that every test process of every run shares.
const CONTAINER_NAME: &str = "hashql-orchestrator-tests";
/// The advisory lock that lets one process at a time create and seed a database.
const SETUP_LOCK: i64 = 0x6F72_6368;
const STARTUP_TIMEOUT: Duration = Duration::from_secs(120);

struct TestContext {
    store: Arc<PostgresStore<Client, NoTransaction, StoreContext<(), Internal>>>,
    entities: SeededEntities,
}

async fn connect(host: &str, port: u16, database: &str) -> Result<Client, Report<SetupError>> {
    let (client, connection) = tokio_postgres::Config::new()
        .user("hash")
        .password("hash")
        .host(host)
        .port(port)
        .dbname(database)
        .connect(NoTls)
        .await
        .change_context(SetupError::Connection)?;
    tokio::spawn(connection);

    Ok(client)
}

/// Finds or starts the shared container and connects to its maintenance database.
async fn try_start() -> Result<(String, u16, Client), Report<SetupError>> {
    let container = Postgres::default()
        .with_user("hash")
        .with_password("hash")
        .with_db_name("hash")
        .with_name("pgvector/pgvector")
        .with_tag("0.8.2-pg18-trixie")
        .with_container_name(CONTAINER_NAME)
        .with_reuse(ReuseDirective::Always)
        .with_cmd([
            "postgres",
            "-c",
            "log_statement=all",
            "-c",
            "log_destination=stderr",
        ])
        .start()
        .await
        .change_context(SetupError::Container)?;

    let host = container
        .get_host()
        .await
        .change_context(SetupError::Container)
        .attach("could not resolve container host")?
        .to_string();
    let port = container
        .get_host_port_ipv4(5432)
        .await
        .change_context(SetupError::Container)
        .attach("could not resolve container port")?;

    let maintenance = connect(&host, port, "hash").await?;

    Ok((host, port, maintenance))
}

/// Starts the shared container, trying again until it accepts a connection.
///
/// nextest runs every test in a process of its own, and several of them reach this at once. Docker
/// creates one container of a name and refuses the others, and a process that finds the container
/// may do so before Postgres listens.
async fn start() -> Result<(String, u16, Client), Report<SetupError>> {
    let deadline = Instant::now() + STARTUP_TIMEOUT;

    loop {
        match try_start().await {
            Ok(started) => return Ok(started),
            Err(report) if Instant::now() >= deadline => return Err(report),
            Err(_) => tokio::time::sleep(Duration::from_millis(250)).await,
        }
    }
}

/// The database of this test binary, and the stamp of its current build.
///
/// The seed and the migrations are compiled into the binary. A database is valid only for the build
/// that filled it, and a new build replaces the database of its binary path.
fn database() -> Result<(String, String), Report<SetupError>> {
    let path = std::env::current_exe().change_context(SetupError::Database)?;
    let metadata = std::fs::metadata(&path).change_context(SetupError::Database)?;
    let modified = metadata
        .modified()
        .change_context(SetupError::Database)?
        .duration_since(UNIX_EPOCH)
        .change_context(SetupError::Database)?;

    let mut hasher = DefaultHasher::new();
    path.hash(&mut hasher);

    Ok((
        format!("orchestrator_{:016x}", hasher.finish()),
        format!("{}:{}", metadata.len(), modified.as_nanos()),
    ))
}

async fn setup() -> Result<TestContext, Report<SetupError>> {
    let (host, port, maintenance) = start().await?;
    let (database, stamp) = database()?;

    // An early return closes the session, which releases the lock.
    maintenance
        .execute("SELECT pg_advisory_lock($1)", &[&SETUP_LOCK])
        .await
        .change_context(SetupError::Database)?;
    maintenance
        .execute(
            "CREATE TABLE IF NOT EXISTS _orchestrator_databases (
                name TEXT PRIMARY KEY,
                stamp TEXT NOT NULL
            )",
            &[],
        )
        .await
        .change_context(SetupError::Database)?;

    let seeded = maintenance
        .query_opt(
            "SELECT 1 FROM _orchestrator_databases WHERE name = $1 AND stamp = $2",
            &[&database, &stamp],
        )
        .await
        .change_context(SetupError::Database)?
        .is_some();

    if !seeded {
        for statement in [
            format!(r#"DROP DATABASE IF EXISTS "{database}" WITH (FORCE)"#),
            format!(r#"CREATE DATABASE "{database}""#),
        ] {
            maintenance
                .execute(&statement, &[])
                .await
                .change_context(SetupError::Database)?;
        }
    }

    let client = connect(&host, port, &database).await?;
    let mut store = PostgresStore::new(
        client,
        None,
        Arc::new(PostgresStoreSettings::default()),
        Arc::new(StoreContext {
            actor: (),
            origin: Internal,
        }),
    );

    let entities = if seeded {
        seed::load(&store).await?
    } else {
        let entities = seed::setup(&mut store).await?;

        maintenance
            .execute(
                "INSERT INTO _orchestrator_databases (name, stamp) VALUES ($1, $2)
                 ON CONFLICT (name) DO UPDATE SET stamp = EXCLUDED.stamp",
                &[&database, &stamp],
            )
            .await
            .change_context(SetupError::Database)?;

        entities
    };

    maintenance
        .execute("SELECT pg_advisory_unlock($1)", &[&SETUP_LOCK])
        .await
        .change_context(SetupError::Database)?;

    Ok(TestContext {
        store: Arc::new(store),
        entities,
    })
}

/// Runs a J-Expr test: parse, lower, build inputs, execute, compare output.
fn run_jexpr_test(
    runtime: &Runtime,
    context: &TestContext,
    path: &std::path::Path,
    expected_output: &std::path::Path,
    bless: bool,
) -> Result<(), Report<TestError>> {
    let source = std::fs::read_to_string(path)
        .change_context(TestError::ReadSource)
        .attach_with(|| format!("{}", path.display()))?;

    let directives = parse_directives(&source);
    let heap = Heap::new();
    let mut pipeline = Pipeline::new(&heap);

    let lowered = match execution::lower(&mut pipeline, &source) {
        Ok(lowered) => lowered,
        Err(diagnostic) => {
            let rendered = render_failure(&source, &pipeline, &diagnostic);
            return Err(Report::new(TestError::Execution).attach(rendered));
        }
    };

    let inputs = build_inputs(
        &heap,
        &lowered.interner.symbols,
        &context.entities,
        &directives.axis,
    );

    match execution::run(
        &mut pipeline,
        runtime,
        context.store.as_client(),
        &inputs,
        directives.entity_fields,
        lowered,
    ) {
        Ok((value, events)) => {
            let rendered = render_success(&source, &value, &events, &pipeline)?;
            compare_or_bless(&rendered, expected_output, bless)
        }
        Err(diagnostic) => {
            let rendered = render_failure(&source, &pipeline, &diagnostic);
            Err(Report::new(TestError::Execution).attach(rendered))
        }
    }
}

/// Runs a programmatic test: build MIR directly, execute, compare output.
///
/// Inputs are constructed from seeded entity data using the same
/// [`build_inputs`] helper as J-Expr tests. The programmatic builder
/// only constructs the MIR bodies; it references inputs via
/// `input.load!` statements.
fn run_programmatic_test(
    runtime: &Runtime,
    context: &TestContext,
    builder: ProgrammaticBuilder,
    expected_output: &std::path::Path,
    bless: bool,
) -> Result<(), Report<TestError>> {
    let heap = Heap::new();
    let mut pipeline = Pipeline::new(&heap);
    let (interner, entry, mut bodies) = builder(&pipeline);

    let inputs = build_inputs(
        &heap,
        &interner.symbols,
        &context.entities,
        &AxisDirectives::default(),
    );

    // Programmatic tests have no J-Expr source, so diagnostics render
    // without source context (all spans are synthetic).
    let source = "";

    match execution::execute(
        &mut pipeline,
        runtime,
        context.store.as_client(),
        &inputs,
        interner,
        entry,
        &mut bodies,
    ) {
        Ok((value, events)) => {
            let rendered = render_success(source, &value, &events, &pipeline)?;
            compare_or_bless(&rendered, expected_output, bless)
        }
        Err(diagnostic) => {
            let rendered = render_failure(source, &pipeline, &diagnostic);
            Err(Report::new(TestError::Execution).attach(rendered))
        }
    }
}

const PROGRAMMATIC_TESTS: &[ProgrammaticTest] = &[
    // TODO(BE-49): run again once properties can be accessed without type checking. The equality
    // compares two `?` operands, which Postgres cannot evaluate safely, and the interpreter fails
    // on an entity whose properties lack the projected key.
    ProgrammaticTest {
        name: "property-access",
        builder: programmatic::property_access,
        ignored: true,
    },
    ProgrammaticTest {
        name: "property-arithmetic",
        builder: programmatic::property_arithmetic,
        ignored: false,
    },
];

fn main() -> Result<(), Report<SetupError>> {
    let arguments = libtest_mimic::Arguments::from_args();
    let bless = std::env::args().any(|arg| arg == "--bless") || std::env::var("BLESS").is_ok();

    let runtime = runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .change_context(SetupError::Container)
        .attach("could not build tokio runtime")?;
    let runtime = Arc::new(runtime);

    // Listing the tests runs no trial, and so starts no container.
    let context = {
        let runtime = Arc::clone(&runtime);
        Arc::new(LazyLock::new(move || runtime.block_on(setup())))
    };

    let ui_dir = test_ui_dir();
    let mut test_cases = discover_jexpr_tests(&ui_dir);
    test_cases.extend(discover_programmatic_tests(&ui_dir, PROGRAMMATIC_TESTS));

    let trials: Vec<_> = test_cases
        .into_iter()
        .map(|test_case| {
            let context = Arc::clone(&context);
            let runtime = Arc::clone(&runtime);
            let ignored = test_case.ignored;

            libtest_mimic::Trial::test(&test_case.name, move || {
                let context = match &**context {
                    Ok(context) => context,
                    Err(report) => return Err(format!("{report:?}").into()),
                };

                let result = match &test_case.source {
                    TestSource::JExpr { path } => {
                        run_jexpr_test(&runtime, context, path, &test_case.expected_output, bless)
                    }
                    TestSource::Programmatic { builder } => run_programmatic_test(
                        &runtime,
                        context,
                        *builder,
                        &test_case.expected_output,
                        bless,
                    ),
                };

                result.map_err(|report| format!("{report:?}").into())
            })
            .with_ignored_flag(ignored)
        })
        .collect();

    libtest_mimic::run(&arguments, trials).exit();
}
