use alloc::borrow::Cow;

use hashql_core::{span::SpanId, symbol::Symbol};
use hashql_diagnostics::{
    Diagnostic, DiagnosticIssues, Label,
    category::{DiagnosticCategory, TerminalDiagnosticCategory},
    diagnostic::Message,
    severity::Severity,
};

pub(crate) type DataInvariantDiagnostic = Diagnostic<DataInvariantDiagnosticCategory, SpanId>;
pub(crate) type DataInvariantDiagnosticIssues =
    DiagnosticIssues<DataInvariantDiagnosticCategory, SpanId>;

const DUPLICATE_STRUCT_FIELD: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "duplicate-struct-field",
    name: "Duplicate struct field",
};

/// Violations detected when verifying invariants on AST data expressions.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum DataInvariantDiagnosticCategory {
    /// A struct value defines the same field name more than once.
    DuplicateStructField,
}

impl DiagnosticCategory for DataInvariantDiagnosticCategory {
    fn id(&self) -> Cow<'_, str> {
        Cow::Borrowed("data-invariant")
    }

    fn name(&self) -> Cow<'_, str> {
        Cow::Borrowed("Data Invariant")
    }

    fn subcategory(&self) -> Option<&dyn DiagnosticCategory> {
        match self {
            Self::DuplicateStructField => Some(&DUPLICATE_STRUCT_FIELD),
        }
    }
}

/// Builds an error diagnostic for a struct literal that repeats `field_name`.
///
/// Points the primary label at `duplicate_span` and attaches `original_span` as secondary context.
pub(crate) fn duplicate_struct_field(
    duplicate_span: SpanId,
    field_name: Symbol<'_>,
    original_span: SpanId,
) -> DataInvariantDiagnostic {
    let mut diagnostic = Diagnostic::new(
        DataInvariantDiagnosticCategory::DuplicateStructField,
        Severity::Error,
    )
    .primary(Label::new(
        duplicate_span,
        format!("duplicate field `{field_name}`"),
    ));

    diagnostic.add_label(Label::new(
        original_span,
        format!("`{field_name}` was first defined here"),
    ));

    diagnostic.add_message(Message::help(
        "remove the duplicate field or use a different name",
    ));

    diagnostic.add_message(Message::note("struct values require unique field names"));

    diagnostic
}
