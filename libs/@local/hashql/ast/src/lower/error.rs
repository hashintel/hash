use alloc::borrow::Cow;

use hashql_core::span::SpanId;
use hashql_diagnostics::{Diagnostic, category::DiagnosticCategory};

use super::{
    data_invariant::error::DataInvariantDiagnosticCategory,
    expander::error::ExpanderDiagnosticCategory, sanitizer::SanitizerDiagnosticCategory,
    type_extractor::error::TypeExtractorDiagnosticCategory,
};

/// A diagnostic produced by a pass in the AST lowering pipeline.
pub type LoweringDiagnostic = Diagnostic<LoweringDiagnosticCategory, SpanId>;

/// Categories of diagnostics emitted by the AST lowering pipeline.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum LoweringDiagnosticCategory {
    /// Name resolution, special form expansion, and import resolution diagnostics.
    Expander(ExpanderDiagnosticCategory),
    /// Invalid AST constructs that survived expansion.
    Sanitizer(SanitizerDiagnosticCategory),
    /// Type definition and type expression extraction diagnostics.
    Extractor(TypeExtractorDiagnosticCategory),
    /// Data invariant violations on AST data expressions.
    DataInvariant(DataInvariantDiagnosticCategory),
}

impl DiagnosticCategory for LoweringDiagnosticCategory {
    fn id(&self) -> Cow<'_, str> {
        Cow::Borrowed("lowering")
    }

    fn name(&self) -> Cow<'_, str> {
        Cow::Borrowed("Lowering")
    }

    fn subcategory(&self) -> Option<&dyn DiagnosticCategory> {
        match self {
            Self::Expander(expander) => Some(expander),
            Self::Sanitizer(sanitizer) => Some(sanitizer),
            Self::Extractor(extractor) => Some(extractor),
            Self::DataInvariant(data_invariant) => Some(data_invariant),
        }
    }
}
