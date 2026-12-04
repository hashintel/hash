use core::alloc::Allocator;

use text_size::{TextRange, TextSize};

use super::{
    BasinParser, ColonRun, classify_colons_at, colon_run_after, followed_by_eof_or_path_sep,
    r#type::parse_type,
};
use crate::{
    error::{Delimiter, ExpectedItem, MissingTypeContext, SyntaxError, SyntaxErrorKind},
    syntax_kind::SyntaxKind,
    syntax_kind_set::{BARE_SYMBOL_PART, GENERIC_ARG_STARTER, GENERIC_ITEM_BOUNDARY, IDENT_TOKEN},
};

/// Controls whether an identifier slot accepts bare symbolic names.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum IdentMode {
    /// Lexical or backtick-escaped identifier only (Basin type paths, struct fields, field
    /// selectors).
    Canonical,
    /// Admits contiguous bare symbol runs as well as standalone `.` and `[]` (J-Expr embedded
    /// identifiers and standalone operator paths).
    EmbeddedBareSymbol,
    /// Admits contiguous bare symbol runs without standalone `.` or `[]` (embedded index
    /// expressions inside `[...]`).
    EmbeddedNoDotBrackets,
}

/// Controls how path segments parse in type versus expression positions.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum PathMode {
    /// Path inside a type expression: canonical `Ident` / `QuotedIdent` segments only.
    Type,
    /// Top-level J-Expr embedded path or expression: permits bare symbol segments including
    /// standalone `.` and `[]`.
    EmbeddedExpr,
    /// Embedded expression nested inside `[...]`: permits bare symbol segments except standalone
    /// `.` and `[]`.
    EmbeddedIndexExpr,
}

impl PathMode {
    const fn ident_mode(self) -> IdentMode {
        match self {
            Self::Type => IdentMode::Canonical,
            Self::EmbeddedExpr => IdentMode::EmbeddedBareSymbol,
            Self::EmbeddedIndexExpr => IdentMode::EmbeddedNoDotBrackets,
        }
    }
}

/// Classification of the identifier parsed by [`parse_ident`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum ParsedIdent {
    /// Bare lexical or backtick-quoted identifier (eligible for `<...>` generic arguments).
    Canonical,
    /// Bare symbol run (not followed by `<...>` generic arguments).
    BareSymbol,
}

/// Parses one `IdentNode` according to `mode`.
pub(crate) fn parse_ident<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    mode: IdentMode,
) -> Option<ParsedIdent> {
    let mut token = parser.peek()?;
    let kind = token.kind();

    if IDENT_TOKEN.contains(kind) {
        token.start_node(SyntaxKind::IdentNode);
        let parser = token.commit();
        parser.finish_node();
        return Some(ParsedIdent::Canonical);
    }

    if mode != IdentMode::Canonical && BARE_SYMBOL_PART.contains(kind) {
        token.start_node(SyntaxKind::IdentNode);
        let parser = token.commit();
        while let Some(next) = parser.peek_adjacent()
            && BARE_SYMBOL_PART.contains(next.kind())
        {
            next.commit();
        }
        parser.finish_node();
        return Some(ParsedIdent::BareSymbol);
    }

    if mode == IdentMode::EmbeddedBareSymbol {
        let range = token.range();
        if kind == SyntaxKind::Dot && followed_by_eof_or_path_sep(token.source(), range.end()) {
            token.start_node(SyntaxKind::IdentNode);
            let parser = token.commit();
            parser.finish_node();
            return Some(ParsedIdent::BareSymbol);
        }

        if kind == SyntaxKind::LBracket {
            let source = token.source();
            let after_open = usize::from(range.end());
            if source.as_bytes().get(after_open) == Some(&b']')
                && followed_by_eof_or_path_sep(source, range.end() + TextSize::new(1))
            {
                token.start_node(SyntaxKind::IdentNode);
                let parser = token.commit();
                parser.peek_adjacent().expect("adjacent `]`").commit();
                parser.finish_node();
                return Some(ParsedIdent::BareSymbol);
            }
        }
    }

    let range = token.range();
    if kind != SyntaxKind::InvalidToken {
        token.push_error(SyntaxError::new(
            range,
            SyntaxErrorKind::UnexpectedToken {
                expected: ExpectedItem::Ident,
                found: kind,
            },
        ));
    }
    token.commit_node(SyntaxKind::Error);
    None
}

/// Parses a `::` separator if the next two non-trivia bytes are adjacent colons.
fn try_bump_path_sep<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
) -> Option<TextRange> {
    let first = parser.peek()?;
    if first.kind() != SyntaxKind::Colon {
        return None;
    }

    let start = first.range().start();
    if matches!(
        classify_colons_at(first.source(), usize::from(start)),
        ColonRun::None | ColonRun::Single
    ) {
        return None;
    }

    let parser = first.commit();
    let second = parser
        .peek_adjacent()
        .expect("ColonRun::Double or TripleOrMore guarantees adjacent `:`");
    let end = second.range().end();
    second.commit();
    Some(TextRange::new(start, end))
}

/// Parses a qualified path (`[::] segment ("::" segment)*`).
pub(crate) fn parse_path<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    mode: PathMode,
) -> bool {
    parser.start_node(SyntaxKind::Path);

    let rooted = try_bump_path_sep(parser);
    if let Some(sep_range) = rooted
        && parser.peek().is_none()
    {
        parser.push_error(SyntaxError::new(
            sep_range,
            SyntaxErrorKind::MissingPathSegment,
        ));
        parser.finish_node();
        return false;
    }

    let mut ok = parse_path_segment(parser, mode);

    while !parser.nesting_exceeded() {
        let Some(sep_range) = try_bump_path_sep(parser) else {
            break;
        };

        if parser.peek().is_none() {
            parser.push_error(SyntaxError::new(
                sep_range,
                SyntaxErrorKind::MissingPathSegment,
            ));
            ok = false;
            break;
        }

        if let Some(mut next) = parser.peek()
            && next.kind() == SyntaxKind::Colon
        {
            let range = next.range();
            next.push_error(SyntaxError::new(range, SyntaxErrorKind::MissingPathSegment));
            ok = false;
            continue;
        }

        if !parse_path_segment(parser, mode) {
            ok = false;
        }
    }

    parser.finish_node();
    ok
}

fn parse_path_segment<A: Allocator + Clone>(
    parser: &mut BasinParser<'_, '_, A>,
    mode: PathMode,
) -> bool {
    parser.start_node(SyntaxKind::PathSegment);

    let parsed = parse_ident(parser, mode.ident_mode());
    if parsed == Some(ParsedIdent::Canonical)
        && !parser.nesting_exceeded()
        && parser.peek_kind() == Some(SyntaxKind::LAngle)
    {
        parse_generic_arg_list(parser);
    }

    parser.finish_node();
    parsed.is_some()
}

fn skip_generic_recovery_run<A: Allocator + Clone>(parser: &mut BasinParser<'_, '_, A>) -> bool {
    // Consume contiguous non-starter tokens in one `Error` node so recovery stays strictly linear
    // on malformed runs such as `Foo<|||||...>`.
    let mut consumed = false;
    parser.start_node(SyntaxKind::Error);
    while let Some(mut bad) = parser.peek() {
        let kind = bad.kind();
        if GENERIC_ITEM_BOUNDARY.contains(kind) || GENERIC_ARG_STARTER.contains(kind) {
            break;
        }
        if kind != SyntaxKind::InvalidToken && !consumed {
            let range = bad.range();
            bad.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::UnexpectedToken {
                    expected: ExpectedItem::Type,
                    found: kind,
                },
            ));
        }
        bad.commit();
        consumed = true;
    }
    parser.finish_node();
    consumed
}

/// Parses `< generic_item ("," generic_item)* [","] >`.
#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "only closing `>` and `,` are structural separators inside `<...>`"
)]
pub(crate) fn parse_generic_arg_list<A: Allocator + Clone>(parser: &mut BasinParser<'_, '_, A>) {
    let Some(mut open) = parser.peek() else {
        return;
    };
    debug_assert_eq!(open.kind(), SyntaxKind::LAngle);
    let open_range = open.range();

    open.start_node(SyntaxKind::GenericArgList);
    let parser = open.commit();

    // Reject empty `<>`.
    if let Some(close) = parser.peek()
        && close.kind() == SyntaxKind::RAngle
    {
        let full = TextRange::new(open_range.start(), close.range().end());
        close.commit();
        parser.push_error(SyntaxError::new(full, SyntaxErrorKind::EmptyGenerics));
        parser.finish_node();
        return;
    }

    let mut parsed_any = false;
    let mut expect_item = true;

    loop {
        if parser.nesting_exceeded() {
            parser.finish_node();
            return;
        }

        let Some(mut token) = parser.peek() else {
            let at = TextRange::empty(parser.last_token_end());
            parser.push_error(SyntaxError::new(
                at,
                SyntaxErrorKind::UnclosedDelimiter {
                    open: open_range,
                    delimiter: Delimiter::Angle,
                },
            ));
            parser.finish_node();
            return;
        };

        match token.kind() {
            SyntaxKind::RAngle => {
                token.commit();
                parser.finish_node();
                return;
            }
            SyntaxKind::Comma => {
                let comma_range = token.range();
                if expect_item {
                    let kind = if parsed_any {
                        SyntaxErrorKind::ConsecutiveComma
                    } else {
                        SyntaxErrorKind::LeadingComma
                    };
                    token.push_error(SyntaxError::new(comma_range, kind));
                    token.commit_node(SyntaxKind::Error);
                } else {
                    token.commit();
                    expect_item = true;
                }
            }
            _ => {
                if !expect_item {
                    let range = token.range();
                    token.push_error(SyntaxError::new(
                        range,
                        SyntaxErrorKind::MissingComma {
                            delimiter: Delimiter::Angle,
                        },
                    ));
                }

                if parse_generic_item(parser) {
                    parsed_any = true;
                    expect_item = false;
                } else if !skip_generic_recovery_run(parser) {
                    break;
                } else {
                    // Recovery consumed malformed tokens, so keep scanning the list.
                }
            }
        }
    }

    parser.finish_node();
}

fn parse_generic_item<A: Allocator + Clone>(parser: &mut BasinParser<'_, '_, A>) -> bool {
    let Some(first) = parser.peek() else {
        return false;
    };
    let kind = first.kind();

    // `Ident` / `QuotedIdent` followed by single `:` or `:::` (leaving `::` for a rooted bound)
    // is a generic constraint `T: Bound`.
    if IDENT_TOKEN.contains(kind)
        && matches!(
            colon_run_after(first.source(), first.range().end()),
            ColonRun::Single | ColonRun::TripleOrMore
        )
    {
        parser.start_node(SyntaxKind::GenericConstraint);
        let _: Option<ParsedIdent> = parse_ident(parser, IdentMode::Canonical);
        let colon_range = parser
            .try_bump(SyntaxKind::Colon)
            .expect("colon_run_after guaranteed a leading `:`");

        match parser.peek_kind() {
            None | Some(SyntaxKind::Comma | SyntaxKind::RAngle) => {
                parser.push_error(SyntaxError::new(
                    colon_range,
                    SyntaxErrorKind::MissingType(MissingTypeContext::ConstraintColon),
                ));
            }
            Some(_) => {
                parse_type(parser);
            }
        }

        parser.finish_node();
        return true;
    }

    if !GENERIC_ARG_STARTER.contains(kind) {
        return false;
    }

    parser.start_node(SyntaxKind::GenericArg);
    parse_type(parser);
    parser.finish_node();
    true
}
