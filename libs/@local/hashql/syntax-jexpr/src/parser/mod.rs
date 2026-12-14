use alloc::borrow::Cow;
use core::{alloc::Allocator, marker::PhantomData, ops::ControlFlow};

use hashql_syntax_core::{
    Language,
    lexer::{Lexer as _, Token as _},
    parser::{LexerError, LexerToken},
    stack::ensure_sufficient_stack,
};
use text_size::{TextRange, TextSize};

use crate::{
    ParserOptions, cst,
    error::{
        DelimiterKind, EofContext, GrammarKind, LexerErrorKind, StringErrorContext, SyntaxError,
        SyntaxErrorKind, UnclosedDelimiters,
    },
    lexer::{LexError, LexedStr, Lexer, StringError, string::EscapeError},
    syntax_kind::SyntaxKind,
    syntax_kind_set::{self, SyntaxKindSet},
};

pub(crate) mod dict;
pub(crate) mod expr;
pub(crate) mod inputs;
pub(crate) mod json;
pub(crate) mod object;
pub(crate) mod recovery;
pub(crate) mod value;

/// Language hooks binding J-Expr's lexer, syntax kinds, and error recovery to
/// [`hashql_syntax_core::Parser`].
pub(crate) struct JExpr(!);

impl Language for JExpr {
    type Error<A: Allocator> = SyntaxError<A>;
    type Lexer<'source> = Lexer<'source>;
    type State = ();
    type Syntax = SyntaxKind;

    #[inline]
    fn lexer(source: &str) -> Lexer<'_> {
        Lexer::new(source)
    }

    #[cold]
    #[inline(never)]
    fn record_lex_error<'source, A>(
        parser: &mut hashql_syntax_core::Parser<'source, '_, Self, A>,
        token: LexerToken<'source, Self>,
        error: LexerError<'source, Self>,
    ) where
        A: Allocator + Clone,
    {
        let token_range = token.range();
        match error {
            LexError::String { error, range } => {
                let error = StringError::from(error);
                let context = string_error_context(
                    parser.lexer(),
                    parser.allocator().clone(),
                    token_range,
                    range,
                    error,
                );

                parser.push_error(SyntaxError::new(
                    range,
                    SyntaxErrorKind::Lexer(LexerErrorKind::InvalidString { error, context }),
                ));
            }
            LexError::SingleQuotedString => {
                let replacement = single_quoted_to_double_quoted(parser.lexer().slice(token_range));
                parser.push_error(SyntaxError::new(
                    token_range,
                    SyntaxErrorKind::Lexer(LexerErrorKind::SingleQuotedString { replacement }),
                ));
            }
            LexError::Number(error) => {
                let raw = parser.lexer().slice(token_range).to_owned();
                parser.push_error(SyntaxError::new(
                    error.range,
                    SyntaxErrorKind::Lexer(LexerErrorKind::InvalidNumber {
                        error: error.kind,
                        token_range,
                        raw,
                    }),
                ));
            }
            LexError::InvalidWord => {
                let word = parser.lexer().slice(token_range);

                // `-Infinity` lexes as a bare `-` and a word, and is one mistake.
                if matches!(word, "Infinity" | "NaN")
                    && let Some(last) = parser.errors_mut().last_mut()
                    && last.range().end() == token_range.start()
                    && let SyntaxErrorKind::Lexer(LexerErrorKind::InvalidNumber {
                        token_range: sign,
                        raw,
                        ..
                    }) = last.kind_mut()
                    && raw == "-"
                {
                    let range = sign.cover(token_range);
                    *last = SyntaxError::new(
                        range,
                        SyntaxErrorKind::Lexer(LexerErrorKind::InvalidToken {
                            text: format!("-{word}"),
                        }),
                    );

                    return;
                }

                parser.push_error(SyntaxError::new(
                    token_range,
                    SyntaxErrorKind::Lexer(LexerErrorKind::InvalidToken {
                        text: word.to_owned(),
                    }),
                ));
            }
            LexError::UnterminatedBlockComment => {
                let opener =
                    TextRange::at(token_range.start(), TextSize::new(2).min(token_range.len()));
                let eof = parser.lexer().eof_offset();
                let unclosed = Vec::new_in(parser.allocator().clone());
                parser.push_error(SyntaxError::new(
                    opener,
                    SyntaxErrorKind::Lexer(LexerErrorKind::UnterminatedBlockComment {
                        eof,
                        unclosed,
                    }),
                ));
            }
            LexError::UnrecognizedCharacter => {
                let text = parser.lexer().slice(token_range);

                // A run of unrecognized characters, such as `*/`, is one mistake.
                if let Some(last) = parser.errors_mut().last_mut()
                    && last.range().end() == token_range.start()
                    && let SyntaxErrorKind::Lexer(LexerErrorKind::InvalidCharacter { text: run }) =
                        last.kind_mut()
                {
                    run.push_str(text);
                    last.extend_to(token_range.end());

                    return;
                }

                parser.push_error(SyntaxError::new(
                    token_range,
                    SyntaxErrorKind::Lexer(LexerErrorKind::InvalidCharacter {
                        text: text.to_owned(),
                    }),
                ));
            }
        }
    }
}

pub(crate) type Parser<'source, 'cache, A> = hashql_syntax_core::Parser<'source, 'cache, JExpr, A>;

pub(crate) type PeekToken<'parser, 'source, 'cache, A> =
    hashql_syntax_core::PeekToken<'parser, 'source, 'cache, JExpr, A, 1>;

pub(crate) type Document<R, A> = hashql_syntax_core::Document<JExpr, R, A>;

/// A language of J-Expr values that a [`Parser`] reads.
///
/// The parser owns what the languages share: constructor objects, arrays, separators and error
/// recovery. A grammar decides which values may stand where the parser expects an item.
pub(crate) trait Grammar {
    /// Marker that selects the item type of [`Document::tree`].
    type Root: cst::TreeRoot<JExpr>;

    /// Grammar flavor used when rendering diagnostics.
    const KIND: GrammarKind;

    /// Whether a constructor object may carry a `#type` field.
    const ALLOW_TYPE_ANNOTATIONS: bool;

    /// Tokens an item starts with.
    const ITEM_FIRST: SyntaxKindSet;

    /// Parses the top-level document node at the current token.
    ///
    /// Defaults to [`Grammar::parse_item`]. Grammars whose root container differs from their
    /// element grammar override this method.
    fn parse_root<A>(parser: &mut Parser<'_, '_, A>)
    where
        Self: Sized,
        A: Allocator + Clone,
    {
        Self::parse_item(parser);
    }

    /// Parses the item at the current token.
    ///
    /// # Implementation Note
    ///
    /// The parser calls this once for every element of a container and does not check that the
    /// call consumed anything. An implementation must consume at least one token, unless the
    /// current token is `,`, `]` or `}` or the input has ended, because the loop over the
    /// elements does not end otherwise. A token that starts no item goes to
    /// [`recovery::recover_unexpected_item`], which reports and consumes it.
    fn parse_item<A>(parser: &mut Parser<'_, '_, A>)
    where
        Self: Sized,
        A: Allocator + Clone;
}

pub(crate) struct RootGrammar<G>(!, PhantomData<fn() -> G>);

impl<G> hashql_syntax_core::Grammar<JExpr> for RootGrammar<G>
where
    G: Grammar,
{
    type Root = G::Root;

    fn parse<A>(parser: &mut Parser<'_, '_, A>)
    where
        A: Allocator + Clone,
    {
        let skipped = parser.skip_invalid_tokens();
        if parser.peek().is_none() {
            if !skipped {
                record_eof(parser, G::ITEM_FIRST, EofContext::Document);
            }
        } else {
            nested(parser, G::parse_root);

            if let Some(trailing) = parser.peek() {
                let trailing_range = trailing.range();
                let trailing_start = trailing_range.start();
                let is_invalid = trailing.kind() == SyntaxKind::InvalidToken;

                let already_reported = parser
                    .errors()
                    .last()
                    .is_some_and(|err| err.range() == trailing_range);
                let error_before = parser.errors().len();

                parser.start_node(SyntaxKind::Error);
                while let Some(token) = parser.peek() {
                    token.commit();
                }
                parser.finish_node();

                if !already_reported && !is_invalid && parser.errors().len() == error_before {
                    let trailing_range = TextRange::new(trailing_start, parser.last_token_end());
                    error(parser, trailing_range, SyntaxErrorKind::ExpectedEof);
                }
            }
        }

        // Flush any remaining trailing trivia into `Root` before closing it.
        parser.flush_trivia();
    }
}

/// Parses `source` under grammar `G` into a lossless CST document.
///
/// # Panics
///
/// Panics if `source.len()` exceeds `u32::MAX` bytes.
#[must_use]
pub(crate) fn parse_cst_in<G, A>(
    source: &str,
    options: ParserOptions,
    alloc: A,
) -> Document<G::Root, A>
where
    G: Grammar,
    A: Allocator + Clone,
{
    Parser::parse_in::<RootGrammar<G>>(source, options, alloc)
}

/// Decodes a peeked J-Expr string token using the lexer's pre-scanned escape metadata.
#[inline]
#[must_use]
pub(crate) fn decode_string<'source, A: Allocator>(
    token: &PeekToken<'_, 'source, '_, A>,
) -> Option<Cow<'source, str>> {
    token.lexer().decode_string(token.token())
}

/// Records a J-Expr syntax error at `range`.
#[inline]
pub(crate) fn error<A: Allocator>(
    parser: &mut Parser<'_, '_, A>,
    range: TextRange,
    kind: SyntaxErrorKind<A>,
) {
    parser.push_error(SyntaxError::new(range, kind));
}

/// Records an unexpected end of input, which a document reports once.
///
/// A later call adds the delimiters it found open to the first report. That report is the
/// unterminated token the input ended in, where there is one.
pub(crate) fn record_eof<A: Allocator>(
    parser: &mut Parser<'_, '_, A>,
    expected: SyntaxKindSet,
    context: EofContext<A>,
) {
    // The report is not always the last error. A value cut short by the end of input can
    // record an error of its own after it.
    let reported = parser
        .errors_mut()
        .iter_mut()
        .rev()
        .find_map(|err| match err.kind_mut() {
            SyntaxErrorKind::Lexer(
                LexerErrorKind::UnterminatedBlockComment { unclosed, .. }
                | LexerErrorKind::InvalidString {
                    error: StringError::Eof,
                    context: StringErrorContext { unclosed, .. },
                }
                | LexerErrorKind::UnexpectedEof {
                    context:
                        EofContext::UnclosedDelimiters(UnclosedDelimiters { open: unclosed, .. }),
                    ..
                },
            ) => Some(Some(unclosed)),
            SyntaxErrorKind::Lexer(
                LexerErrorKind::InvalidString {
                    error: StringError::Escape(EscapeError::Eof),
                    ..
                }
                | LexerErrorKind::UnexpectedEof { .. },
            ) => Some(None),
            SyntaxErrorKind::Lexer(_)
            | SyntaxErrorKind::ExpectedEof
            | SyntaxErrorKind::NestingLimit { .. }
            | SyntaxErrorKind::Array(_)
            | SyntaxErrorKind::Object(_) => None,
        });

    if let Some(unclosed) = reported {
        if let Some(unclosed) = unclosed
            && let EofContext::UnclosedDelimiters(additional) = context
        {
            unclosed.extend(additional.open);
        }

        return;
    }

    let eof_range = TextRange::empty(parser.eof_offset());
    error(
        parser,
        eof_range,
        SyntaxErrorKind::Lexer(LexerErrorKind::UnexpectedEof { expected, context }),
    );
}

/// Records that the end of input left the container opened at `open` unclosed.
///
/// `trailing` is the range of the commas after the last element, which the suggested closing
/// delimiter replaces.
pub(crate) fn record_unclosed_eof<A>(
    parser: &mut Parser<'_, '_, A>,
    open: TextRange,
    delimiter: DelimiterKind,
    trailing: Option<TextRange>,
) where
    A: Allocator + Clone,
{
    let close_at = trailing.unwrap_or_else(|| TextRange::empty(parser.last_token_end()));

    let mut unclosed = Vec::with_capacity_in(1, parser.allocator().clone());
    unclosed.push((delimiter, open));

    record_eof(
        parser,
        SyntaxKindSet::from_kind(delimiter.close_kind()),
        EofContext::UnclosedDelimiters(UnclosedDelimiters {
            open: unclosed,
            close_at,
        }),
    );
}

/// Consumes the container at the current token into one [`SyntaxKind::Error`] node.
///
/// A loop counts the delimiters, and the nesting inside the container costs no stack.
fn skip_container<A>(parser: &mut Parser<'_, '_, A>)
where
    A: Allocator + Clone,
{
    parser.start_node(SyntaxKind::Error);

    let mut open = 0_usize;
    while let Some(token) = parser.peek() {
        let kind = token.kind();
        if syntax_kind_set::OPENING_DELIMITER.contains(kind) {
            open += 1;
        } else if syntax_kind_set::CLOSING_DELIMITER.contains(kind) {
            open -= 1;
        } else {
            // Every other token belongs to the innermost open container.
        }

        token.commit_skipped();
        if open == 0 {
            break;
        }
    }

    parser.finish_node();
}

/// Reports and skips an opening delimiter past [`ParserOptions::nesting_limit`].
pub(crate) fn skip_over_nested_container<A>(parser: &mut Parser<'_, '_, A>) -> ControlFlow<()>
where
    A: Allocator + Clone,
{
    if parser.depth() > parser.nesting_limit()
        && let Some(token) = parser.peek()
        && syntax_kind_set::OPENING_DELIMITER.contains(token.kind())
    {
        let range = token.range();
        let limit = parser.options().nesting_limit;
        error(parser, range, SyntaxErrorKind::NestingLimit { limit });
        skip_container(parser);

        return ControlFlow::Break(());
    }

    ControlFlow::Continue(())
}

/// Parses a value with `parse` one nesting level down.
///
/// Past [`ParserOptions::nesting_limit`] levels, this reports a container at its opening
/// delimiter and skips through the matching closing delimiter without invoking `parse`.
pub(crate) fn nested<A>(parser: &mut Parser<'_, '_, A>, parse: impl FnOnce(&mut Parser<'_, '_, A>))
where
    A: Allocator + Clone,
{
    parser.with_depth(|parser| {
        if skip_over_nested_container(parser).is_continue() {
            ensure_sufficient_stack(|| parse(parser));
        }
    });
}

/// Converts a single-line single-quoted string `'...'` into a verified double-quoted JSON string.
#[expect(
    clippy::string_slice,
    reason = "single-quoted tokens always begin and end with ASCII `'`, so +1/-1 are char bounds"
)]
fn single_quoted_to_double_quoted(raw: &str) -> Option<String> {
    if raw.len() < 2 || !raw.starts_with('\'') || !raw.ends_with('\'') {
        return None;
    }

    let inner = &raw[1..(raw.len() - 1)];
    let mut body = String::with_capacity(inner.len() + 2);
    let mut chars = inner.chars();
    while let Some(character) = chars.next() {
        match character {
            '\\' => match chars.next() {
                Some('\'') => body.push('\''),
                Some(other) => {
                    body.push('\\');
                    body.push(other);
                }
                None => return None,
            },
            '"' => body.push_str(r#"\""#),
            other => body.push(other),
        }
    }
    body.push('"');

    let lexed = LexedStr::new(&body).ok()?;
    (lexed.consumed() == body.len()).then(|| format!("\"{body}"))
}

fn string_error_context<A: Allocator>(
    lexer: &Lexer<'_>,
    alloc: A,
    token_range: TextRange,
    error_range: TextRange,
    error: StringError,
) -> StringErrorContext<A> {
    let open_quote = TextRange::at(token_range.start(), TextSize::new(1).min(token_range.len()));
    let control_byte = (error == StringError::Control)
        .then(|| lexer.slice(error_range).as_bytes().first().copied())
        .flatten();

    let (high_surrogate, invalid_unit) =
        if error == StringError::Escape(EscapeError::ExpectedLowSurrogate) {
            let slice = lexer.slice(error_range);
            let parsed = slice
                .strip_prefix(r"\u")
                .and_then(|hex| u16::from_str_radix(hex, 16).ok());

            match parsed {
                Some(unit) if (0xD800..=0xDBFF).contains(&unit) => (None, Some(unit)),
                Some(unit) if error_range.start() >= token_range.start() + TextSize::new(7) => {
                    let prev =
                        TextRange::new(error_range.start() - TextSize::new(6), error_range.start());
                    let high = lexer.slice(prev).starts_with(r"\u").then_some(prev);
                    (high, Some(unit))
                }
                other => (None, other),
            }
        } else {
            (None, None)
        };

    StringErrorContext {
        open_quote,
        control_byte,
        high_surrogate,
        invalid_unit,
        unclosed: Vec::new_in(alloc),
    }
}

#[cfg(test)]
mod tests {
    use alloc::alloc::Global;

    use super::Parser;
    use crate::{ParserOptions, cst, syntax_kind::SyntaxKind};

    #[test]
    fn peek_drop_commit_and_eof() {
        let mut parser = Parser::new_in(" /* lead */ { 1 } ", ParserOptions::default(), Global);
        parser.start_node_raw(SyntaxKind::Root);

        // Dropping `PeekToken` leaves the buffered token intact for subsequent peeks.
        assert_eq!(
            parser.peek().map(|token| token.kind()),
            Some(SyntaxKind::LBrace)
        );
        let brace = parser.peek().expect("buffered `{` survives drop");
        assert_eq!(brace.kind(), SyntaxKind::LBrace);
        brace.commit();

        let number = parser.peek().expect("number follows `{`");
        assert_eq!(number.kind(), SyntaxKind::Number);
        number.commit();

        let close = parser.peek().expect("`}` follows number");
        assert_eq!(close.kind(), SyntaxKind::RBrace);
        close.commit();

        assert!(parser.peek().is_none());
        assert!(parser.peek().is_none());

        parser.finish_node();
        let document = parser.finish::<cst::ExprRoot>();
        assert_eq!(document.green().to_string(), " /* lead */ { 1 } ");
    }
}
