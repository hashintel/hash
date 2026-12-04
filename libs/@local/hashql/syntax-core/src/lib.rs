//! # HashQL syntax core
//!
//! Shared lossless concrete syntax tree, token-stream, and recursive-descent parser foundation for
//! HashQL syntax frontends.
//!
//! Frontends define their own [`SyntaxKind`], [`lexer::Lexer`], and [`parser::Language`]
//! implementations while reusing the borrowed green-tree wrappers in [`cst`], compile-time kind
//! sets in [`SyntaxKindSet`], lookahead and tree-building machinery in [`parser`], and span
//! mapping in [`span`].
//!
//! ## Workspace dependencies
#![doc = hash_doc_mermaid::mermaid!("../docs/dependency-diagram.mmd")]
#![cfg_attr(test, feature(const_cmp, derive_const))]
#![feature(
    // Language Features
    const_trait_impl,
    impl_restriction,

    // Library Features
    allocator_ext,
    const_convert,
    const_manually_drop_take,
)]

extern crate alloc;

pub mod cst;
pub mod lexer;
pub mod parser;
pub mod span;
pub mod stack;
pub mod syntax_kind;
pub mod syntax_kind_set;

pub use self::{
    parser::{
        Document, Grammar, GreenTree, Language, ParseCache, Parser, ParserOptions, PeekToken,
    },
    span::SpanMapper,
    syntax_kind::{RawSyntaxKind, SyntaxKind},
    syntax_kind_set::{Conjunction, SyntaxKindSet, SyntaxKindSetStorage},
};
