use hashql_ast::{
    format::SyntaxDump as _,
    lower::{data_invariant::DataInvariantVerification, expander::Expander, sanitizer::Sanitizer},
    node::expr::Expr,
    visit::Visitor as _,
};
use hashql_core::{
    heap::{ScopeAllocator as _, Scratch},
    module::{ModuleRegistry, namespace::ModuleNamespace},
    r#type::environment::Environment,
};
use hashql_diagnostics::Diagnostic;

use super::{
    RunContext, Suite, SuiteDiagnostic,
    common::{process_issues, should_continue},
};

pub(crate) struct AstLowerDataInvariantSuite;

impl Suite for AstLowerDataInvariantSuite {
    fn name(&self) -> &'static str {
        "ast/lower/data-invariant"
    }

    fn description(&self) -> &'static str {
        "Data invariant verification on AST expressions"
    }

    fn run<'heap>(
        &self,
        RunContext {
            heap,
            diagnostics,
            suite_directives,
            reports,
            ..
        }: RunContext<'_, 'heap>,
        mut expr: Expr<'heap>,
    ) -> Result<String, SuiteDiagnostic> {
        let environment = Environment::new(heap);
        let registry = ModuleRegistry::new(&environment);
        let mut scratch = Scratch::new();

        let mut namespace = ModuleNamespace::new(&registry);
        namespace.import_prelude();

        scratch.as_mut_scope().scoped(|scratch| {
            let mut expander = Expander::new(namespace, scratch);
            expander.visit_expr(&mut expr);
            process_issues(diagnostics, expander.take_diagnostics())
        })?;

        let mut sanitizer = Sanitizer::new();
        sanitizer.visit_expr(&mut expr);
        process_issues(diagnostics, sanitizer.take_diagnostics())?;

        let issues = scratch.as_mut_scope().scoped(|scratch| {
            let mut verifier = DataInvariantVerification::new(scratch);
            verifier.visit_expr(&mut expr);
            verifier.take_diagnostics()
        });

        if should_continue(self, suite_directives, reports) {
            diagnostics.extend(issues.map(Diagnostic::boxed));
        } else {
            process_issues(diagnostics, issues)?;
        }

        Ok(expr.syntax_dump_to_string())
    }
}
