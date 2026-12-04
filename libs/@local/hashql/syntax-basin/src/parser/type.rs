use core::alloc::Allocator;

use hashql_syntax_core::stack::ensure_sufficient_stack;
use text_size::TextRange;

use super::{
    BasinParser, BasinPeek, ColonRun, classify_colons_at,
    path::{PathMode, parse_path},
    record_nesting_limit, type_paren,
};
use crate::{
    error::{ExpectedItem, MissingTypeContext, SyntaxError, SyntaxErrorKind, TypeOpKind},
    syntax_kind::SyntaxKind,
};

/// Parses a Basin type expression (`UnionType`, `IntersectionType`, or primary type).
pub(crate) fn parse_type<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    if parser.nesting_exceeded() {
        return;
    }

    let next_depth = parser.depth() + 1;
    if next_depth > parser.nesting_limit() {
        record_nesting_limit(parser);
        return;
    }

    parser.with_depth(|parser| {
        ensure_sufficient_stack(|| {
            if next_depth > parser.state().subtree_max_depth {
                parser.state_mut().subtree_max_depth = next_depth;
            }
            parse_type_inner(parser);
        });
    });
}

fn parse_type_inner<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    parser.flush_trivia();
    let checkpoint = parser.checkpoint();
    parse_type_primary(parser);

    if parser.nesting_exceeded() {
        return;
    }

    let Some((mut first_op, node_kind)) = peek_type_binop(parser) else {
        return;
    };

    let syntax_kind = match node_kind {
        TypeOpKind::Union => SyntaxKind::UnionType,
        TypeOpKind::Intersection => SyntaxKind::IntersectionType,
    };

    first_op.start_node_at(checkpoint, syntax_kind);
    let first_op_range = bump_type_binop(first_op, node_kind);

    let mut mixed_reported = false;

    parse_type_rhs(parser, node_kind, first_op_range);

    while !parser.nesting_exceeded()
        && let Some((op_token, next_kind)) = peek_type_binop(parser)
    {
        let op_range = bump_type_binop(op_token, next_kind);
        if next_kind != node_kind && !mixed_reported {
            mixed_reported = true;
            parser.push_error(SyntaxError::new(
                op_range,
                SyntaxErrorKind::MixedTypeOperators {
                    first_op: first_op_range,
                    first_kind: node_kind,
                    second_kind: next_kind,
                },
            ));
        }

        parse_type_rhs(parser, next_kind, op_range);
    }

    parser.finish_node();
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "only `|` and `&` act as binary type operators"
)]
fn peek_type_binop<'parser, 'source, 'cache, A>(
    parser: &'parser mut BasinParser<'source, 'cache, A>,
) -> Option<(BasinPeek<'parser, 'source, 'cache, A>, TypeOpKind)>
where
    A: Allocator + Clone,
{
    let token = parser.peek()?;
    let op = match token.kind() {
        SyntaxKind::Pipe => TypeOpKind::Union,
        SyntaxKind::Amp => TypeOpKind::Intersection,
        _ => return None,
    };
    Some((token, op))
}

fn bump_type_binop<A>(first: BasinPeek<'_, '_, '_, A>, kind: TypeOpKind) -> TextRange
where
    A: Allocator + Clone,
{
    let token_kind = match kind {
        TypeOpKind::Union => SyntaxKind::Pipe,
        TypeOpKind::Intersection => SyntaxKind::Amp,
    };

    let start = first.range().start();
    let mut end = first.range().end();
    let parser = first.commit();

    if let Some(second) = parser.peek_adjacent()
        && second.kind() == token_kind
    {
        end = second.range().end();
        second.commit();
        let doubled = TextRange::new(start, end);
        parser.push_error(SyntaxError::new(
            doubled,
            SyntaxErrorKind::DoubleTypeOperator(kind),
        ));
        return doubled;
    }

    TextRange::new(start, end)
}

fn parse_type_rhs<A>(parser: &mut BasinParser<'_, '_, A>, op_kind: TypeOpKind, op_range: TextRange)
where
    A: Allocator + Clone,
{
    let missing = match op_kind {
        TypeOpKind::Union => MissingTypeContext::Pipe,
        TypeOpKind::Intersection => MissingTypeContext::Amp,
    };

    match parser.peek_kind() {
        None
        | Some(
            SyntaxKind::RParen
            | SyntaxKind::RAngle
            | SyntaxKind::Comma
            | SyntaxKind::Pipe
            | SyntaxKind::Amp,
        ) => {
            parser.push_error(SyntaxError::new(
                op_range,
                SyntaxErrorKind::MissingType(missing),
            ));
        }
        Some(_) => parse_type_primary(parser),
    }
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "non-type-starter tokens all funnel to the UnexpectedToken recovery arm"
)]
fn parse_type_primary<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    let Some(mut token) = parser.peek() else {
        return;
    };

    match token.kind() {
        SyntaxKind::Underscore => {
            token.start_node(SyntaxKind::InferType);

            let parser = token.commit();
            parser.finish_node();
        }
        SyntaxKind::Bang => {
            token.start_node(SyntaxKind::NeverType);

            let parser = token.commit();
            parser.finish_node();
        }
        SyntaxKind::Question => {
            token.start_node(SyntaxKind::UnknownType);

            let parser = token.commit();
            parser.finish_node();
        }
        SyntaxKind::LParen => {
            type_paren::parse_type_paren(token);
        }
        SyntaxKind::Ident | SyntaxKind::QuotedIdent => {
            parser.start_node(SyntaxKind::PathType);

            let _: bool = parse_path(parser, PathMode::Type);
            parser.finish_node();
        }
        SyntaxKind::Colon => {
            let start = token.range().start();
            if matches!(
                classify_colons_at(token.source(), usize::from(start)),
                ColonRun::Double | ColonRun::TripleOrMore
            ) {
                parser.start_node(SyntaxKind::PathType);
                let _: bool = parse_path(parser, PathMode::Type);

                parser.finish_node();
            } else {
                let range = token.range();
                token.push_error(SyntaxError::new(
                    range,
                    SyntaxErrorKind::UnexpectedToken {
                        expected: ExpectedItem::Type,
                        found: SyntaxKind::Colon,
                    },
                ));

                token.commit_node(SyntaxKind::Error);
            }
        }
        SyntaxKind::InvalidToken => {
            token.commit_node(SyntaxKind::Error);
        }
        other => {
            let range = token.range();
            token.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::UnexpectedToken {
                    expected: ExpectedItem::Type,
                    found: other,
                },
            ));
            token.commit_node(SyntaxKind::Error);
        }
    }
}
