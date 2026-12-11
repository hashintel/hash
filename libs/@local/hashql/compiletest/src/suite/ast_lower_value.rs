use hashql_ast::{
    format::SyntaxDump as _,
    lower::lower_value,
    node::{expr::Expr, value::Value},
};
use hashql_core::heap::Scratch;
use hashql_diagnostics::{Failure, Success};

use super::{
    RunContext, Suite, SuiteDiagnostic,
    common::{process_status, should_continue},
};

pub(crate) struct AstLowerValueSuite;

impl Suite for AstLowerValueSuite {
    fn name(&self) -> &'static str {
        "ast/lower/value"
    }

    fn description(&self) -> &'static str {
        "Standalone AST value lowering"
    }

    fn run<'heap>(
        &self,
        RunContext {
            diagnostics,
            suite_directives,
            reports,
            ..
        }: RunContext<'_, 'heap>,
        expr: Expr<'heap>,
    ) -> Result<String, SuiteDiagnostic> {
        let mut scratch = Scratch::new();
        let mut value = Value::new_unchecked(expr);

        let status = lower_value(&mut value, scratch.as_mut_scope());

        if should_continue(self, suite_directives, reports) {
            match status {
                Ok(Success {
                    value: (),
                    advisories,
                }) => {
                    diagnostics.extend(advisories.generalize().boxed());
                }
                Err(Failure { primary, secondary }) => {
                    diagnostics.push(primary.generalize().boxed());
                    diagnostics.extend(secondary.boxed());
                }
            }
        } else {
            process_status(diagnostics, status)?;
        }

        Ok(value.into_expr().syntax_dump_to_string())
    }
}
