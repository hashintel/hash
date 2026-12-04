//! # HashQL J-Expr syntax
//!
//! Parser and HashQL AST lowerer for J-Expr.
//!
//! Start with [`Parser`] for parsing a J-Expr document into a [`hashql_ast::node::expr::Expr`],
//! [`hashql_ast::node::value::Value`], or an inputs map, or [`JsonPointers`] for RFC 6901 JSON
//! Pointer resolution. With the `schemars` feature, `schema` describes all three document kinds as
//! JSON Schemas.
//!
//! # Example
//!
//! ```
//! use std::alloc::Global;
//!
//! use hashql_core::{heap::Heap, span::SpanTable};
//! use hashql_diagnostics::source::SourceId;
//! use hashql_syntax_jexpr::{Parser, ParserOptions};
//!
//! let source = r##"{"#literal": 42}"##;
//! let heap = Heap::new();
//! let mut spans = SpanTable::new(SourceId::new_unchecked(0));
//! let success = Parser::new(&heap, &mut spans, ParserOptions::default())
//!     .parse_expr_in(source, Global)
//!     .expect("valid literal parses to an AST expression");
//! assert!(success.advisories.is_empty());
//! ```
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
#![expect(clippy::indexing_slicing)]
#![cfg_attr(test, feature(decl_macro))]
#![feature(
    // Language Features
    const_trait_impl,

    // Library Features
    ascii_char,
    byte_str,
    const_cmp,
    const_convert,
    portable_simd,
)]

extern crate alloc;

use alloc::collections::BTreeMap;
use core::alloc::Allocator;

use hashql_ast::node::{expr::Expr, value::Value};
use hashql_core::{
    heap::Heap,
    span::{SpanId, SpanTable},
    symbol::Symbol,
};
use hashql_diagnostics::Status;

#[cfg(feature = "bench")]
#[doc(hidden)]
pub mod bench;
pub(crate) mod cst;
pub(crate) mod embedded;
pub mod error;
pub(crate) mod lexer;
pub(crate) mod lower;
pub(crate) mod parser;
pub(crate) mod pointer;
#[cfg(feature = "schemars")]
pub mod schema;
mod span;
pub(crate) mod syntax_kind;
pub(crate) mod syntax_kind_set;
#[cfg(test)]
mod tests;

pub use hashql_syntax_core::ParserOptions;

use self::span::JExprSpanTable;
pub use self::{
    error::{JExprDiagnostic, JExprDiagnosticCategory},
    pointer::{JsonPointer, JsonPointers},
    span::Span,
};

/// Parser from J-Expr source to the HashQL AST.
pub struct Parser<'heap, 'spans> {
    heap: &'heap Heap,
    spans: JExprSpanTable<'spans>,
    options: ParserOptions,
}

impl<'heap, 'spans> Parser<'heap, 'spans> {
    /// Creates a parser that allocates the AST in `heap` and inserts its spans into `spans`.
    #[must_use]
    pub const fn new(
        heap: &'heap Heap,
        spans: &'spans mut SpanTable<Span>,
        options: ParserOptions,
    ) -> Self {
        Self {
            heap,
            spans: JExprSpanTable::new(spans),
            options,
        }
    }

    /// Parses a J-Expr document into an [`Expr`] alongside an RFC 6901 [`JsonPointers`] resolver.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical, syntactic, and
    /// embedded-DSL diagnostics collected across the document.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_expr_with_pointers_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> (
        Status<Expr<'heap>, JExprDiagnosticCategory, SpanId>,
        JsonPointers,
    ) {
        let parse =
            parser::parse_cst_in::<parser::expr::ExprGrammar, _>(source, self.options, &alloc);

        let status =
            lower::lower_expr_in(self.heap, self.spans.as_mut(), self.options, &parse, &alloc);
        (status, JsonPointers::from_tree(parse.into_tree()))
    }

    /// Parses a J-Expr document and lowers it into an arena-allocated HashQL [`Expr`].
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical, syntactic, and
    /// embedded-DSL diagnostics collected across the document.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_expr_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<Expr<'heap>, JExprDiagnosticCategory, SpanId> {
        self.parse_expr_with_pointers_in(source, alloc).0
    }

    /// Parses a J-Expr value into a [`Value`] alongside an RFC 6901 [`JsonPointers`] resolver.
    ///
    /// Only primitive literals and compound data constructors (`#literal`, `#struct`, `#tuple`,
    /// `#list`, and `#dict`) are accepted. Type annotations, paths, and function calls are
    /// rejected.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// collected across the document.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_value_with_pointers_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> (
        Status<Value<'heap>, JExprDiagnosticCategory, SpanId>,
        JsonPointers,
    ) {
        let parse =
            parser::parse_cst_in::<parser::value::ValueGrammar, _>(source, self.options, &alloc);

        let status =
            lower::lower_value_in(self.heap, self.spans.as_mut(), self.options, &parse, &alloc);
        (status, JsonPointers::from_tree(parse.into_tree()))
    }

    /// Parses a J-Expr value into an arena-allocated HashQL [`Value`].
    ///
    /// Only primitive literals and compound data constructors (`#literal`, `#struct`, `#tuple`,
    /// `#list`, and `#dict`) are accepted. Type annotations, paths, and function calls are
    /// rejected.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// collected across the document.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_value_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<Value<'heap>, JExprDiagnosticCategory, SpanId> {
        self.parse_value_with_pointers_in(source, alloc).0
    }

    /// Parses a J-Expr inputs object into a map from input name to [`Value`] alongside an RFC 6901
    /// [`JsonPointers`] resolver.
    ///
    /// Expects a top-level JSON object whose keys are unique input names and whose values follow
    /// the [`Value`] subset (`#literal`, `#struct`, `#tuple`, `#list`, and `#dict` without type
    /// annotations, paths, or calls).
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical, syntactic, and duplicate
    /// key diagnostics collected across the document.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_inputs_with_pointers_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> (
        Status<BTreeMap<Symbol<'heap>, Value<'heap>>, JExprDiagnosticCategory, SpanId>,
        JsonPointers,
    ) {
        let parse =
            parser::parse_cst_in::<parser::inputs::InputsGrammar, _>(source, self.options, &alloc);

        let status =
            lower::lower_inputs_in(self.heap, self.spans.as_mut(), self.options, &parse, &alloc);
        (status, JsonPointers::from_tree(parse.into_tree()))
    }

    /// Parses a J-Expr inputs object into a map from input name to [`Value`].
    ///
    /// Expects a top-level JSON object whose keys are unique input names and whose values follow
    /// the [`Value`] subset (`#literal`, `#struct`, `#tuple`, `#list`, and `#dict` without type
    /// annotations, paths, or calls).
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical, syntactic, and duplicate
    /// key diagnostics collected across the document.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    ///
    /// # Example
    ///
    /// ```
    /// use std::alloc::Global;
    ///
    /// use hashql_core::{
    ///     heap::{Heap, SymbolAllocator as _},
    ///     span::SpanTable,
    /// };
    /// use hashql_diagnostics::source::SourceId;
    /// use hashql_syntax_jexpr::{Parser, ParserOptions};
    ///
    /// let source = r##"{"limit": {"#literal": 10}}"##;
    /// let heap = Heap::new();
    /// let mut spans = SpanTable::new(SourceId::new_unchecked(0));
    /// let success = Parser::new(&heap, &mut spans, ParserOptions::default())
    ///     .parse_inputs_in(source, Global)
    ///     .expect("valid inputs object parses to a map");
    ///
    /// assert!(success.value.contains_key(&heap.alloc_symbol("limit")));
    /// ```
    pub fn parse_inputs_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<BTreeMap<Symbol<'heap>, Value<'heap>>, JExprDiagnosticCategory, SpanId> {
        self.parse_inputs_with_pointers_in(source, alloc).0
    }
}
