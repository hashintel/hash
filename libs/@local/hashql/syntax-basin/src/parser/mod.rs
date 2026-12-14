use core::alloc::Allocator;

use hashql_syntax_core::{
    Grammar, Language, ParseCache, ParserOptions,
    lexer::Token as _,
    parser::{LexerError, LexerToken},
};
use text_size::TextRange;

use crate::{
    cst,
    error::{ExpectedItem, SyntaxError, SyntaxErrorKind},
    lexer::{Lexer, TokenError, classify_lex_error},
    syntax_kind::SyntaxKind,
};

pub(crate) mod expr;
pub(crate) mod path;
pub(crate) mod r#type;
mod type_paren;

pub(crate) type BasinParser<'source, 'cache, A> =
    hashql_syntax_core::Parser<'source, 'cache, Basin, A>;

pub(crate) type BasinPeek<'parser, 'source, 'cache, A> =
    hashql_syntax_core::parser::PeekToken<'parser, 'source, 'cache, Basin, A, 1>;

pub(crate) type Document<R, A> = hashql_syntax_core::Document<Basin, R, A>;

/// Language-specific scratch state carried on [`hashql_syntax_core::Parser`].
#[derive(Debug, Default)]
pub(crate) struct BasinState {
    /// Maximum AST depth observed inside the current recursive subtree.
    pub subtree_max_depth: u32,
}

/// Language marker implementing [`hashql_syntax_core::Language`] for Basin syntax.
pub(crate) struct Basin(!);

impl Language for Basin {
    type Error<A: Allocator> = SyntaxError;
    type Lexer<'source> = Lexer<'source>;
    type State = BasinState;
    type Syntax = SyntaxKind;

    fn lexer(source: &str) -> Self::Lexer<'_> {
        Lexer::new(source)
    }

    #[cold]
    #[inline(never)]
    fn record_lex_error<'source, A>(
        parser: &mut hashql_syntax_core::Parser<'source, '_, Self, A>,
        token: LexerToken<'source, Self>,
        TokenError: LexerError<'source, Self>,
    ) where
        A: Allocator + Clone,
    {
        let range = token.range();
        let error = classify_lex_error(range, parser.slice(range));
        parser.push_error(SyntaxError::new(range, SyntaxErrorKind::Lex(error)));
    }
}

/// Records a nesting-limit violation on the first crossing.
pub(crate) fn record_nesting_limit<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    if parser.mark_nesting_exceeded() {
        let range = parser.source_range();
        let limit = parser.options().nesting_limit;

        parser.push_error(SyntaxError::new(
            range,
            SyntaxErrorKind::NestingLimit { limit },
        ));
    }
}

/// Consumes all remaining tokens through EOF without emitting further diagnostics once the parser
/// exceeds its nesting limit.
pub(crate) fn drain_after_nesting_limit<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    if parser.peek().is_some() {
        parser.start_node(SyntaxKind::Error);

        while let Some(token) = parser.peek() {
            token.commit_skipped();
        }

        parser.finish_node();
    }

    parser.flush_trivia();
}

/// Consumes any unexpected trailing tokens after a root item and flushes trailing trivia through
/// EOF so every document remains lossless.
pub(crate) fn finish_trailing<A>(parser: &mut BasinParser<'_, '_, A>, expected: ExpectedItem)
where
    A: Allocator + Clone,
{
    if parser.nesting_exceeded() {
        drain_after_nesting_limit(parser);

        return;
    }

    if let Some(first) = parser.peek()
        && first.kind() == SyntaxKind::InvalidToken
    {
        first.commit_node(SyntaxKind::Error);
        if parser.peek().is_none() {
            parser.flush_trivia();

            return;
        }
    }

    let trailing = parser.peek().map(|mut first| {
        let start = first.range().start();
        let single_colon = matches!(expected, ExpectedItem::Path | ExpectedItem::Expr)
            && first.kind() == SyntaxKind::Colon;

        if single_colon {
            let colon_range = first.range();
            first.push_error(SyntaxError::new(
                colon_range,
                SyntaxErrorKind::SingleColonInPath,
            ));
        }

        (start, first.range().end(), single_colon)
    });

    if let Some((start, mut end, single_colon)) = trailing {
        parser.start_node(SyntaxKind::Error);

        while let Some(token) = parser.peek() {
            end = token.range().end();
            token.commit_skipped();
        }

        parser.finish_node();

        if !single_colon {
            parser.push_error(SyntaxError::new(
                TextRange::new(start, end),
                SyntaxErrorKind::UnexpectedTrailingContent(expected),
            ));
        }
    }

    parser.flush_trivia();
}

/// Drains any remaining tokens into an `Error` node without emitting another diagnostic.
pub(crate) fn drain_remaining_as_error<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    if parser.peek().is_some() {
        parser.start_node(SyntaxKind::Error);

        while let Some(token) = parser.peek() {
            token.commit_skipped();
        }

        parser.finish_node();
    }

    parser.flush_trivia();
}

/// Root grammar for a standalone identifier (`parse_ident`).
pub(crate) struct IdentGrammar;

impl Grammar<Basin> for IdentGrammar {
    type Root = cst::IdentRoot;

    fn parse<A>(parser: &mut BasinParser<'_, '_, A>)
    where
        A: Allocator + Clone,
    {
        if parser.peek().is_none() {
            let range = parser.source_range();

            parser.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::EmptyInput(ExpectedItem::Ident),
            ));
            parser.flush_trivia();

            return;
        }

        if path::parse_ident(parser, path::IdentMode::EmbeddedBareSymbol).is_some() {
            finish_trailing(parser, ExpectedItem::Ident);
        } else {
            drain_remaining_as_error(parser);
        }
    }
}

/// Root grammar for a qualified path (`parse_path`).
pub(crate) struct PathGrammar;

impl Grammar<Basin> for PathGrammar {
    type Root = cst::PathRoot;

    fn parse<A>(parser: &mut BasinParser<'_, '_, A>)
    where
        A: Allocator + Clone,
    {
        if parser.peek().is_none() {
            let range = parser.source_range();

            parser.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::EmptyInput(ExpectedItem::Path),
            ));
            parser.flush_trivia();

            return;
        }

        if path::parse_path(parser, path::PathMode::EmbeddedExpr) {
            finish_trailing(parser, ExpectedItem::Path);
        } else {
            drain_remaining_as_error(parser);
        }
    }
}

/// Root grammar for a type expression (`parse_type`).
pub(crate) struct TypeGrammar;

impl Grammar<Basin> for TypeGrammar {
    type Root = cst::TypeRoot;

    fn parse<A>(parser: &mut BasinParser<'_, '_, A>)
    where
        A: Allocator + Clone,
    {
        if parser.peek().is_none() {
            let range = parser.source_range();

            parser.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::EmptyInput(ExpectedItem::Type),
            ));
            parser.flush_trivia();

            return;
        }

        r#type::parse_type(parser);
        finish_trailing(parser, ExpectedItem::Type);
    }
}

/// Root grammar for a Phase 1 / J-Expr embedded expression (`parse_expr`).
pub(crate) struct ExprGrammar;

impl Grammar<Basin> for ExprGrammar {
    type Root = cst::ExprRoot;

    fn parse<A>(parser: &mut BasinParser<'_, '_, A>)
    where
        A: Allocator + Clone,
    {
        if parser.peek().is_none() {
            let range = parser.source_range();
            parser.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::EmptyInput(ExpectedItem::Expr),
            ));
            parser.flush_trivia();
            return;
        }

        if expr::parse_expr(parser) {
            finish_trailing(parser, ExpectedItem::Expr);
        } else {
            drain_remaining_as_error(parser);
        }
    }
}

#[must_use]
pub(crate) fn parse_cst_in<G, A>(
    source: &str,
    options: ParserOptions,
    alloc: A,
) -> Document<G::Root, A>
where
    G: Grammar<Basin>,
    A: Allocator + Clone,
{
    BasinParser::parse_in::<G>(source, options, alloc)
}

#[must_use]
pub(crate) fn parse_cst_with_cache_in<G, A>(
    source: &str,
    cache: &mut ParseCache,
    options: ParserOptions,
    alloc: A,
) -> Document<G::Root, A>
where
    G: Grammar<Basin>,
    A: Allocator + Clone,
{
    BasinParser::parse_with_cache_in::<G>(source, cache, options, alloc)
}
