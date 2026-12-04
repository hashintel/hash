use core::alloc::Allocator;

use hashql_syntax_core::parser::Checkpoint;
use text_size::TextRange;

use super::{
    BasinParser, ColonRun, classify_colons_at, colon_run_after, followed_by_rparen,
    path::{IdentMode, ParsedIdent, parse_ident},
    r#type::parse_type,
};
use crate::{
    error::{Delimiter, ExpectedItem, MissingTypeContext, SyntaxError, SyntaxErrorKind},
    syntax_kind::SyntaxKind,
    syntax_kind_set::{IDENT_TOKEN, PAREN_ITEM_BOUNDARY, SyntaxKindSet, TYPE_STARTER},
};

pub(super) fn parse_type_paren<A: Allocator + Clone>(parser: &mut BasinParser<'_, '_, A>) {
    let open = parser.peek().expect("caller checked `(`");
    let open_range = open.range();
    let checkpoint = open.checkpoint();
    let parser = open.commit();

    // Empty tuple `()`.
    if let Some(mut close) = parser.peek()
        && close.kind() == SyntaxKind::RParen
    {
        close.start_node_at(checkpoint, SyntaxKind::TupleType);

        let parser = close.commit();
        parser.finish_node();
        return;
    }

    // Empty struct `(:)` versus rooted path `(::Root)`.
    if let Some(mut colon) = parser.peek()
        && colon.kind() == SyntaxKind::Colon
    {
        let colon_start = colon.range().start();
        if classify_colons_at(colon.source(), usize::from(colon_start)) == ColonRun::Single
            && followed_by_rparen(colon.source(), colon.range().end())
        {
            colon.start_node_at(checkpoint, SyntaxKind::StructType);

            let parser = colon.commit();
            parser
                .peek()
                .expect("followed_by_rparen guaranteed `)`")
                .commit();

            parser.finish_node();
            return;
        }
    }

    // Struct `(ident: Type, ...)` versus tuple or grouped type `(Type)` / `(Type, ...)`.
    let is_struct = parser.peek().is_some_and(|first| {
        IDENT_TOKEN.contains(first.kind())
            && matches!(
                colon_run_after(first.source(), first.range().end()),
                ColonRun::Single | ColonRun::TripleOrMore
            )
    });
    if is_struct {
        parser.start_node_at(checkpoint, SyntaxKind::StructType);

        parse_struct_fields(parser, open_range);

        parser.finish_node();
        return;
    }

    // Leading comma inside parentheses, e.g. `(, Int)`.
    if let Some(mut comma) = parser.peek()
        && comma.kind() == SyntaxKind::Comma
    {
        let range = comma.range();
        comma.start_node_at(checkpoint, SyntaxKind::TupleType);
        comma.push_error(SyntaxError::new(range, SyntaxErrorKind::LeadingComma));

        let parser = comma.commit_node(SyntaxKind::Error);

        parse_tuple_tail(parser, open_range);

        parser.finish_node();
        return;
    }

    // First element could be a grouped `(T)` or a tuple `(T, ...)`. Wrap as `TupleField` only if
    // a comma follows.
    parser.flush_trivia();
    let first_checkpoint = parser.checkpoint();
    parse_type(parser);

    if parser.nesting_exceeded() {
        parser.start_node_at(checkpoint, SyntaxKind::ParenType);
        parser.finish_node();

        return;
    }

    parse_type_paren_after_first(parser, checkpoint, first_checkpoint, open_range);
}

fn parse_type_paren_after_first<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    checkpoint: Checkpoint,
    first_checkpoint: Checkpoint,
    open_range: TextRange,
) {
    match parser.peek_kind() {
        Some(SyntaxKind::RParen) => {
            parser.start_node_at(checkpoint, SyntaxKind::ParenType);
            parser.peek().expect("buffered `)`").commit();

            parser.finish_node();
        }
        Some(SyntaxKind::Comma) => {
            parser.start_node_at(first_checkpoint, SyntaxKind::TupleField);
            parser.finish_node();
            parser.start_node_at(checkpoint, SyntaxKind::TupleType);
            parser.peek().expect("buffered `,`").commit();

            parse_tuple_tail(parser, open_range);

            parser.finish_node();
        }
        Some(_) => {
            // Recovery: unexpected token after first type inside `(...)`, such as `(name String)`.
            parser.start_node_at(checkpoint, SyntaxKind::ParenType);
            if let Some(mut bad) = parser.peek() {
                let range = bad.range();
                bad.push_error(SyntaxError::new(
                    range,
                    SyntaxErrorKind::MissingComma {
                        delimiter: Delimiter::Paren,
                    },
                ));
            }

            skip_until_rparen(parser, open_range);

            parser.finish_node();
        }
        None => {
            parser.start_node_at(checkpoint, SyntaxKind::ParenType);
            let at = TextRange::empty(parser.last_token_end());
            parser.push_error(SyntaxError::new(
                at,
                SyntaxErrorKind::UnclosedDelimiter {
                    open: open_range,
                    delimiter: Delimiter::Paren,
                },
            ));

            parser.finish_node();
        }
    }
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "only `)` and `,` are structural delimiters inside a struct type"
)]
fn parse_struct_fields<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    open_range: TextRange,
) {
    let mut expect_field = true;
    let mut parsed_any = false;

    loop {
        if parser.nesting_exceeded() {
            return;
        }

        let Some(mut token) = parser.peek() else {
            let at = TextRange::empty(parser.last_token_end());
            parser.push_error(SyntaxError::new(
                at,
                SyntaxErrorKind::UnclosedDelimiter {
                    open: open_range,
                    delimiter: Delimiter::Paren,
                },
            ));

            return;
        };

        match token.kind() {
            SyntaxKind::RParen => {
                token.commit();
                return;
            }
            SyntaxKind::Comma => {
                let comma_range = token.range();
                if expect_field {
                    let kind = if parsed_any {
                        SyntaxErrorKind::ConsecutiveComma
                    } else {
                        SyntaxErrorKind::LeadingComma
                    };

                    token.push_error(SyntaxError::new(comma_range, kind));
                    token.commit_node(SyntaxKind::Error);
                } else {
                    token.commit();
                    expect_field = true;
                }
            }
            _ => {
                if !expect_field {
                    let range = token.range();
                    token.push_error(SyntaxError::new(
                        range,
                        SyntaxErrorKind::MissingComma {
                            delimiter: Delimiter::Paren,
                        },
                    ));
                }

                if parse_struct_field(parser) {
                    parsed_any = true;
                    expect_field = false;
                } else {
                    skip_paren_recovery_run(parser, IDENT_TOKEN, ExpectedItem::Ident);
                }
            }
        }
    }
}

fn parse_struct_field<A: Allocator + Clone>(parser: &mut BasinParser<'_, '_, A>) -> bool {
    if !parser
        .peek()
        .is_some_and(|first| IDENT_TOKEN.contains(first.kind()))
    {
        return false;
    }

    parser.start_node(SyntaxKind::StructField);
    let _: Option<ParsedIdent> = parse_ident(parser, IdentMode::Canonical);

    let colon_range = parser.try_bump(SyntaxKind::Colon);
    if colon_range.is_none() {
        if let Some(mut next) = parser.peek() {
            let range = next.range();

            next.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::MissingColonInStructField,
            ));
        } else {
            let at = TextRange::empty(parser.last_token_end());

            parser.push_error(SyntaxError::new(
                at,
                SyntaxErrorKind::MissingColonInStructField,
            ));
        }
    }

    match parser.peek_kind() {
        None | Some(SyntaxKind::Comma | SyntaxKind::RParen) => {
            let at = colon_range.unwrap_or_else(|| TextRange::empty(parser.last_token_end()));
            parser.push_error(SyntaxError::new(
                at,
                SyntaxErrorKind::MissingType(MissingTypeContext::StructColon),
            ));
        }
        Some(_) => {
            parse_type(parser);
        }
    }

    parser.finish_node();
    true
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "only `)` and `,` are structural delimiters inside a tuple type"
)]
fn parse_tuple_tail<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    open_range: TextRange,
) {
    let mut expect_field = true;

    loop {
        if parser.nesting_exceeded() {
            return;
        }

        let Some(mut token) = parser.peek() else {
            let at = TextRange::empty(parser.last_token_end());
            parser.push_error(SyntaxError::new(
                at,
                SyntaxErrorKind::UnclosedDelimiter {
                    open: open_range,
                    delimiter: Delimiter::Paren,
                },
            ));

            return;
        };

        match token.kind() {
            SyntaxKind::RParen => {
                token.commit();
                return;
            }
            SyntaxKind::Comma => {
                let comma_range = token.range();
                if expect_field {
                    token.push_error(SyntaxError::new(
                        comma_range,
                        SyntaxErrorKind::ConsecutiveComma,
                    ));

                    token.commit_node(SyntaxKind::Error);
                } else {
                    token.commit();
                    expect_field = true;
                }
            }
            kind => {
                if !expect_field {
                    let range = token.range();
                    token.push_error(SyntaxError::new(
                        range,
                        SyntaxErrorKind::MissingComma {
                            delimiter: Delimiter::Paren,
                        },
                    ));
                }

                if TYPE_STARTER.contains(kind) {
                    parser.start_node(SyntaxKind::TupleField);

                    parse_type(parser);

                    parser.finish_node();
                    expect_field = false;
                } else {
                    skip_paren_recovery_run(parser, TYPE_STARTER, ExpectedItem::Type);
                }
            }
        }
    }
}

fn skip_paren_recovery_run<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    item_starters: SyntaxKindSet,
    expected: ExpectedItem,
) {
    let mut reported = false;
    parser.start_node(SyntaxKind::Error);
    while let Some(mut bad) = parser.peek() {
        let kind = bad.kind();
        if PAREN_ITEM_BOUNDARY.contains(kind) || item_starters.contains(kind) {
            break;
        }

        if kind != SyntaxKind::InvalidToken && !reported {
            let range = bad.range();
            bad.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::UnexpectedToken {
                    expected,
                    found: kind,
                },
            ));

            reported = true;
        }

        bad.commit();
    }
    parser.finish_node();
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "only nested parentheses affect paren-recovery depth tracking"
)]
fn skip_until_rparen<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    open_range: TextRange,
) {
    let mut depth = 0_u32;
    parser.start_node(SyntaxKind::Error);

    while let Some(token) = parser.peek() {
        match token.kind() {
            SyntaxKind::LParen => {
                depth += 1;
                token.commit();
            }
            SyntaxKind::RParen if depth == 0 => {
                parser.finish_node();
                parser.peek().expect("buffered `)`").commit();
                return;
            }
            SyntaxKind::RParen => {
                depth -= 1;
                token.commit();
            }
            _ => {
                token.commit();
            }
        }
    }

    parser.finish_node();

    let at = TextRange::empty(parser.last_token_end());
    parser.push_error(SyntaxError::new(
        at,
        SyntaxErrorKind::UnclosedDelimiter {
            open: open_range,
            delimiter: Delimiter::Paren,
        },
    ));
}
