use core::alloc::Allocator;

use text_size::TextRange;

use super::{BasinParser, BasinPeek, r#type::parse_type};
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

/// Commits `token` when it fills a whole path segment, followed by `::` or the end of input.
///
/// Returns the token unchanged otherwise.
fn try_commit_segment<'parser, 'source, 'cache, A>(
    token: BasinPeek<'parser, 'source, 'cache, A>,
) -> Result<&'parser mut BasinParser<'source, 'cache, A>, BasinPeek<'parser, 'source, 'cache, A>>
where
    A: Allocator + Clone,
{
    let token = match token.peek_next() {
        Ok(pair) => {
            let [_, next] = pair.kinds();
            let token = pair.into_first();

            if next != SyntaxKind::ColonColon {
                return Err(token);
            }

            token
        }
        Err(token) => token,
    };

    Ok(token.commit())
}

/// Parses one `IdentNode` according to `mode`.
pub(crate) fn parse_ident<A>(
    parser: &mut BasinParser<'_, '_, A>,
    mode: IdentMode,
) -> Option<ParsedIdent>
where
    A: Allocator + Clone,
{
    let mut token = parser.peek()?;
    let kind = token.kind();

    if IDENT_TOKEN.contains(kind) {
        token.commit_node(SyntaxKind::IdentNode);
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

    let range = token.range();
    if mode == IdentMode::EmbeddedBareSymbol {
        if kind == SyntaxKind::Dot {
            let checkpoint = token.checkpoint();

            match try_commit_segment(token) {
                Ok(parser) => {
                    parser.start_node_at(checkpoint, SyntaxKind::IdentNode);
                    parser.finish_node();
                    return Some(ParsedIdent::BareSymbol);
                }
                Err(dot) => token = dot,
            }
        }

        if kind == SyntaxKind::LBracket {
            let checkpoint = token.checkpoint();
            let parser = token.commit();

            if let Some(close) = parser.peek_adjacent()
                && close.kind() == SyntaxKind::RBracket
                && let Ok(parser) = try_commit_segment(close)
            {
                parser.start_node_at(checkpoint, SyntaxKind::IdentNode);
                parser.finish_node();
                return Some(ParsedIdent::BareSymbol);
            }

            parser.push_error(SyntaxError::new(
                range,
                SyntaxErrorKind::UnexpectedToken {
                    expected: ExpectedItem::Ident,
                    found: SyntaxKind::LBracket,
                },
            ));

            parser.start_node_at(checkpoint, SyntaxKind::Error);
            parser.finish_node();
            return None;
        }
    }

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

/// Parses a qualified path (`[::] segment ("::" segment)*`).
pub(crate) fn parse_path<A>(parser: &mut BasinParser<'_, '_, A>, mode: PathMode) -> bool
where
    A: Allocator + Clone,
{
    parser.start_node(SyntaxKind::Path);

    let rooted = parser.try_bump(SyntaxKind::ColonColon);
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
        let Some(sep_range) = parser.try_bump(SyntaxKind::ColonColon) else {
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
            && matches!(next.kind(), SyntaxKind::Colon | SyntaxKind::ColonColon)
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

fn parse_path_segment<A>(parser: &mut BasinParser<'_, '_, A>, mode: PathMode) -> bool
where
    A: Allocator + Clone,
{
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

fn skip_generic_recovery_run<A>(parser: &mut BasinParser<'_, '_, A>) -> bool
where
    A: Allocator + Clone,
{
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
pub(crate) fn parse_generic_arg_list<A>(parser: &mut BasinParser<'_, '_, A>)
where
    A: Allocator + Clone,
{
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

fn parse_generic_item<A>(parser: &mut BasinParser<'_, '_, A>) -> bool
where
    A: Allocator + Clone,
{
    let Some(first) = parser.peek() else {
        return false;
    };
    let kind = first.kind();

    // An identifier followed by `:` opens a generic constraint `T: Bound`.
    if IDENT_TOKEN.contains(kind)
        && let Ok(mut pair) = first.peek_next()
        && let [_, SyntaxKind::Colon] = pair.kinds()
    {
        pair.start_node(SyntaxKind::GenericConstraint);

        let colon = pair.advance_node(SyntaxKind::IdentNode);
        let colon_range = colon.range();
        let parser = colon.commit();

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
