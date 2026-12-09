//! Verification of structural invariants on AST data expressions.
//!
//! Enforces invariants on data constructors (such as unique field names in struct literals) and
//! removes invalid duplicate entries in place while recording diagnostics for each violation.

use core::mem;

use hashql_core::{
    collections::fast_hash_map_with_capacity_in, heap::ScopeAllocator, symbol::Ident,
};

use self::error::DataInvariantDiagnosticIssues;
use crate::{
    node::expr::{StructExpr, r#struct::StructEntry},
    visit::{self, Visitor},
};

pub mod error;

/// Verifier for structural invariants on AST data expressions.
///
/// Ensures every [`StructExpr`] defines unique field names. When a field name repeats, the first
/// entry is retained, later duplicates are removed in place, and a diagnostic is recorded for each
/// duplicate.
pub struct DataInvariantVerification<S> {
    diagnostics: DataInvariantDiagnosticIssues,
    scratch: S,
}

impl<S> DataInvariantVerification<S> {
    /// Creates a verifier that allocates traversal scratch space from `scratch`.
    #[must_use]
    pub const fn new(scratch: S) -> Self {
        Self {
            diagnostics: DataInvariantDiagnosticIssues::new(),
            scratch,
        }
    }

    /// Returns all accumulated diagnostics and clears them from this verifier.
    pub fn take_diagnostics(&mut self) -> DataInvariantDiagnosticIssues {
        mem::take(&mut self.diagnostics)
    }
}

impl<'heap, 'scratch, S> Visitor<'heap> for DataInvariantVerification<S>
where
    S: ScopeAllocator<'scratch>,
{
    fn visit_struct_expr(&mut self, expr: &mut StructExpr<'heap>) {
        self.scratch.scoped(|scratch| {
            let mut seen = fast_hash_map_with_capacity_in(expr.entries.len(), &scratch);

            expr.entries.retain(
                |&StructEntry {
                     id: _,
                     span: _,
                     key:
                         Ident {
                             span: key_span,
                             value: key,
                         },
                     value: _,
                 }| {
                    if let Err(occupied) = seen.try_insert(key, key_span) {
                        self.diagnostics.push(error::duplicate_struct_field(
                            key_span,
                            key,
                            *occupied.entry.get(),
                        ));
                        return false;
                    }

                    true
                },
            );
        });

        visit::walk_struct_expr(self, expr);
    }
}
