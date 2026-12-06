//! Entry points through which the `basin` benchmark target reaches crate-internal lexing and CST
//! parsing.

use alloc::alloc::Global;
use core::hint::black_box;

use hashql_syntax_core::{
    lexer::{Lexer as _, Token as _},
    parser::Grammar,
};

use crate::{
    ParserOptions,
    lexer::Lexer,
    parser::{self, Basin, ExprGrammar, PathGrammar, TypeGrammar},
};

/// Tokenizes `source` without constructing a syntax tree.
///
/// # Panics
///
/// Panics if the input contains a lexical error.
pub fn tokenize(source: &str) {
    let mut lexer = Lexer::new(source);
    while let Some(token) = lexer.next_token() {
        assert!(
            token.error().is_none(),
            "benchmark input should contain only valid tokens"
        );
        black_box(token.kind());
    }
}

fn parse_cst<G>(source: &str)
where
    G: Grammar<Basin>,
{
    let document = parser::parse_cst_in::<G, _>(source, ParserOptions::default(), Global);
    assert!(
        document.is_valid(),
        "benchmark input should parse without syntax errors"
    );
    black_box(document);
}

/// Parses `source` as a qualified path into a lossless CST without lowering it.
///
/// # Panics
///
/// Panics if the input contains a syntax error.
pub fn parse_path_cst(source: &str) {
    parse_cst::<PathGrammar>(source);
}

/// Parses `source` as a type expression into a lossless CST without lowering it.
///
/// # Panics
///
/// Panics if the input contains a syntax error.
pub fn parse_type_cst(source: &str) {
    parse_cst::<TypeGrammar>(source);
}

/// Parses `source` as a path or postfix access expression into a lossless CST without lowering
/// it.
///
/// # Panics
///
/// Panics if the input contains a syntax error.
pub fn parse_expr_cst(source: &str) {
    parse_cst::<ExprGrammar>(source);
}
