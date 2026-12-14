use core::alloc::Allocator;

use hashql_syntax_core::{parser::Checkpoint, stack::ensure_sufficient_stack};
use text_size::TextRange;

use super::{
    BasinParser, BasinPeek,
    path::{IdentMode, PathMode, parse_ident, parse_path},
    record_nesting_limit,
};
use crate::{
    error::{Delimiter, ExpectedItem, SyntaxError, SyntaxErrorKind},
    syntax_kind::SyntaxKind,
    syntax_kind_set::{IDENT_TOKEN, POSTFIX_STARTER},
};

/// Parses a top-level Phase 1 / J-Expr embedded expression (`_` or path with postfix accesses).
pub(crate) fn parse_expr<A>(parser: &mut BasinParser<'_, '_, A>) -> bool
where
    A: Allocator + Clone,
{
    if let Some(mut first) = parser.peek()
        && first.kind() == SyntaxKind::Underscore
    {
        first.start_node(SyntaxKind::UnderscoreExpr);

        let parser = first.commit();
        parser.finish_node();

        return true;
    }

    parse_expr_path(parser, PathMode::EmbeddedExpr)
}

/// Parses a path followed by zero or more postfix `.field`, `.0`, `[0]`, or `[expr_path]`
/// accesses, tracking exact subtree height against `ParserOptions::nesting_limit`.
pub(crate) fn parse_expr_path<A>(parser: &mut BasinParser<'_, '_, A>, mode: PathMode) -> bool
where
    A: Allocator + Clone,
{
    if parser.nesting_exceeded() {
        return false;
    }

    let next_depth = parser.depth() + 1;
    if next_depth > parser.nesting_limit() {
        record_nesting_limit(parser);

        return false;
    }

    parser.with_depth(|parser| {
        ensure_sufficient_stack(|| parse_expr_path_inner(parser, mode, next_depth))
    })
}

fn parse_field_access<A>(mut dot: BasinPeek<'_, '_, '_, A>, checkpoint: Checkpoint)
where
    A: Allocator + Clone,
{
    dot.start_node_at(checkpoint, SyntaxKind::FieldExpr);
    let dot_range = dot.range();
    let parser = dot.commit();

    match parser.peek() {
        None => {
            parser.push_error(SyntaxError::new(
                dot_range,
                SyntaxErrorKind::MissingFieldName,
            ));
        }
        Some(selector) if IDENT_TOKEN.contains(selector.kind()) => {
            let _: Option<super::path::ParsedIdent> = parse_ident(parser, IdentMode::Canonical);
        }
        Some(selector) if selector.kind() == SyntaxKind::Integer => {
            selector.commit();
        }
        Some(selector) if selector.kind() == SyntaxKind::InvalidToken => {
            selector.commit_node(SyntaxKind::Error);
        }
        Some(mut selector) => {
            let range = selector.range();
            let found = selector.kind();

            selector.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::InvalidFieldSelector { found },
            ));
            selector.commit_node(SyntaxKind::Error);
        }
    }

    parser.finish_node();
}

fn parse_index_access<A>(mut open: BasinPeek<'_, '_, '_, A>, checkpoint: Checkpoint)
where
    A: Allocator + Clone,
{
    open.start_node_at(checkpoint, SyntaxKind::IndexExpr);

    let open_range = open.range();
    let parser = open.commit();

    match parser.peek() {
        None => {
            parser.push_error(SyntaxError::new(
                open_range,
                SyntaxErrorKind::MissingIndexExpr,
            ));
        }
        Some(close) if close.kind() == SyntaxKind::RBracket => {
            let full = TextRange::new(open_range.start(), close.range().end());

            close.commit();
            parser.push_error(SyntaxError::new(full, SyntaxErrorKind::EmptyIndex));
        }
        Some(int_tok) if int_tok.kind() == SyntaxKind::Integer => {
            int_tok.commit();
            expect_rbracket(parser, open_range);
        }
        Some(_) => {
            let _: bool = parse_expr_path(parser, PathMode::EmbeddedIndexExpr);
            if !parser.nesting_exceeded() {
                expect_rbracket(parser, open_range);
            }
        }
    }

    parser.finish_node();
}

fn parse_expr_path_inner<A>(
    parser: &mut BasinParser<'_, '_, A>,
    mode: PathMode,
    base_depth: u32,
) -> bool
where
    A: Allocator + Clone,
{
    let parent_max = parser.state().subtree_max_depth;
    parser.state_mut().subtree_max_depth = base_depth;

    parser.flush_trivia();
    let checkpoint = parser.checkpoint();

    // Check for an unexpected token that cannot begin a path so diagnostics name "an expression"
    // rather than "an identifier".
    if let Some(mut first) = parser.peek()
        && matches!(
            first.kind(),
            SyntaxKind::Integer
                | SyntaxKind::LParen
                | SyntaxKind::RParen
                | SyntaxKind::RBracket
                | SyntaxKind::LBrace
                | SyntaxKind::RBrace
                | SyntaxKind::Comma
                | SyntaxKind::Semicolon
                | SyntaxKind::Underscore
        )
    {
        let range = first.range();
        let found = first.kind();

        first.push_error(SyntaxError::new(
            range,
            SyntaxErrorKind::UnexpectedToken {
                expected: ExpectedItem::Expr,
                found,
            },
        ));
        first.commit_node(SyntaxKind::Error);

        parser.state_mut().subtree_max_depth = parent_max.max(base_depth);

        return false;
    }

    parser.start_node(SyntaxKind::PathExpr);
    let ok = parse_path(parser, mode);
    parser.finish_node();

    let mut subtree_max = parser.state().subtree_max_depth;
    if !ok || parser.nesting_exceeded() {
        parser.state_mut().subtree_max_depth = parent_max.max(subtree_max);

        return false;
    }

    let nesting_limit = parser.nesting_limit();

    loop {
        if subtree_max >= nesting_limit {
            if parser.at_set(POSTFIX_STARTER) {
                record_nesting_limit(parser);
            }

            break;
        }

        parser.state_mut().subtree_max_depth = base_depth;

        let Some(token) = parser.peek() else {
            break;
        };

        if token.kind() == SyntaxKind::Dot {
            parse_field_access(token, checkpoint);
        } else if token.kind() == SyntaxKind::LBracket {
            parse_index_access(token, checkpoint);
        } else {
            break;
        }

        if parser.nesting_exceeded() {
            break;
        }

        let next_depth = subtree_max
            .saturating_add(1)
            .max(parser.state().subtree_max_depth);

        if next_depth > parser.nesting_limit() {
            record_nesting_limit(parser);
            break;
        }

        subtree_max = next_depth;
        parser.record_depth(subtree_max);
    }

    parser.state_mut().subtree_max_depth = parent_max.max(subtree_max);
    true
}

fn expect_rbracket<A>(parser: &mut BasinParser<'_, '_, A>, open_range: TextRange)
where
    A: Allocator + Clone,
{
    if let Some(close) = parser.peek()
        && close.kind() == SyntaxKind::RBracket
    {
        close.commit();
        return;
    }

    let last_end = parser.last_token_end();
    let at = parser
        .peek()
        .map_or_else(|| TextRange::empty(last_end), |token| token.range());
    parser.push_error(SyntaxError::new(
        at,
        SyntaxErrorKind::UnclosedDelimiter {
            open: open_range,
            delimiter: Delimiter::Bracket,
        },
    ));
}
