//! # HashQL Basin syntax
//!
//! Human-oriented HashQL syntax parser and AST lowerer built on [`hashql_syntax_core`].
//!
//! Start with [`Parser`] to parse identifiers, qualified paths, type expressions, and path/access
//! expressions into arena-allocated HashQL AST nodes. Standalone callers supply a [`SpanTable`] of
//! [`Span`] values through [`Parser::new`], while embedded hosts supply a custom [`SpanMapper`]
//! through [`Parser::with_mapper`] and may share a [`ParseCache`] across short fragments.
//!
//! # Example
//!
//! ```
//! use std::alloc::Global;
//!
//! use hashql_core::{heap::Heap, span::SpanTable};
//! use hashql_diagnostics::source::SourceId;
//! use hashql_syntax_basin::{Parser, ParserOptions};
//!
//! let heap = Heap::new();
//! let mut spans = SpanTable::new(SourceId::new_unchecked(0));
//! let success = Parser::new(&heap, &mut spans, ParserOptions::default())
//!     .parse_type_in("List<Integer | String>", Global)
//!     .expect("valid Basin type parses to an AST type");
//! assert!(success.advisories.is_empty());
//! ```
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
#![expect(clippy::indexing_slicing, clippy::string_slice)]
#![feature(
    // Language Features
    const_trait_impl,

    // Library Features
    char_is_xid,
    const_cmp,
    const_convert,
)]

extern crate alloc;

use core::alloc::Allocator;

use hashql_ast::node::{expr::Expr, path::Path, r#type::Type};
use hashql_core::{
    heap::Heap,
    span::{SpanId, SpanTable},
    symbol::Ident,
};
use hashql_diagnostics::Status;

#[cfg(feature = "bench")]
#[doc(hidden)]
pub mod bench;
pub(crate) mod cst;
pub mod error;
pub(crate) mod lexer;
pub(crate) mod lower;
pub(crate) mod parser;
mod span;
pub(crate) mod syntax_kind;
pub(crate) mod syntax_kind_set;
#[cfg(test)]
mod tests;

pub use hashql_syntax_core::{ParseCache, ParserOptions, SpanMapper};

pub use self::{
    error::{BasinDiagnostic, BasinDiagnosticCategory, LexerDiagnosticCategory},
    span::{Span, SpanTableMapper},
};

/// Parser from Basin source text to arena-allocated HashQL AST nodes.
pub struct Parser<'heap, M> {
    heap: &'heap Heap,
    mapper: M,
    options: ParserOptions,
}

impl<'heap, 'spans> Parser<'heap, SpanTableMapper<'spans>> {
    /// Creates a standalone parser that allocates AST nodes in `heap` and records source spans in
    /// `spans`.
    #[must_use]
    pub const fn new(
        heap: &'heap Heap,
        spans: &'spans mut SpanTable<Span>,
        options: ParserOptions,
    ) -> Self {
        Self {
            heap,
            mapper: SpanTableMapper::new(spans),
            options,
        }
    }
}

impl<'heap, M> Parser<'heap, M>
where
    M: SpanMapper,
{
    /// Creates a parser that translates source byte offsets through `mapper`.
    #[must_use]
    pub const fn with_mapper(heap: &'heap Heap, mapper: M, options: ParserOptions) -> Self {
        Self {
            heap,
            mapper,
            options,
        }
    }

    /// Parses a single identifier into an [`Ident`].
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_ident_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<Ident<'heap>, BasinDiagnosticCategory, SpanId> {
        let document =
            parser::parse_cst_in::<parser::IdentGrammar, _>(source, self.options, &alloc);
        lower::lower_ident_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a single identifier into an [`Ident`], reusing `cache` for green-tree interning.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_ident_with_cache_in<A: Allocator>(
        &mut self,
        source: &str,
        cache: &mut ParseCache,
        alloc: A,
    ) -> Status<Ident<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_with_cache_in::<parser::IdentGrammar, _>(
            source,
            cache,
            self.options,
            &alloc,
        );
        lower::lower_ident_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a qualified path into a [`Path`].
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_path_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<Path<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_in::<parser::PathGrammar, _>(source, self.options, &alloc);
        lower::lower_path_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a qualified path into a [`Path`], reusing `cache` for green-tree interning.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_path_with_cache_in<A: Allocator>(
        &mut self,
        source: &str,
        cache: &mut ParseCache,
        alloc: A,
    ) -> Status<Path<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_with_cache_in::<parser::PathGrammar, _>(
            source,
            cache,
            self.options,
            &alloc,
        );
        lower::lower_path_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a Basin type expression into a [`Type`].
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_type_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<Type<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_in::<parser::TypeGrammar, _>(source, self.options, &alloc);
        lower::lower_type_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a Basin type expression into a [`Type`], reusing `cache` for green-tree interning.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical and syntactic diagnostics
    /// reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_type_with_cache_in<A: Allocator>(
        &mut self,
        source: &str,
        cache: &mut ParseCache,
        alloc: A,
    ) -> Status<Type<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_with_cache_in::<parser::TypeGrammar, _>(
            source,
            cache,
            self.options,
            &alloc,
        );
        lower::lower_type_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a path or postfix access expression into an [`Expr`].
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical, syntactic, and index
    /// bounds diagnostics reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_expr_in<A: Allocator>(
        &mut self,
        source: &str,
        alloc: A,
    ) -> Status<Expr<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_in::<parser::ExprGrammar, _>(source, self.options, &alloc);
        lower::lower_expr_in(self.heap, &mut self.mapper, &document, &alloc)
    }

    /// Parses a path or postfix access expression into an [`Expr`], reusing `cache` for green-tree
    /// interning.
    ///
    /// # Errors
    ///
    /// Returns a [`hashql_diagnostics::Failure`] containing all lexical, syntactic, and index
    /// bounds diagnostics reported for the input.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    pub fn parse_expr_with_cache_in<A: Allocator>(
        &mut self,
        source: &str,
        cache: &mut ParseCache,
        alloc: A,
    ) -> Status<Expr<'heap>, BasinDiagnosticCategory, SpanId> {
        let document = parser::parse_cst_with_cache_in::<parser::ExprGrammar, _>(
            source,
            cache,
            self.options,
            &alloc,
        );
        lower::lower_expr_in(self.heap, &mut self.mapper, &document, &alloc)
    }
}
