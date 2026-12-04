use hashql_syntax_core::lexer::assert_source_len;
use text_size::{TextRange, TextSize};
use unicode_properties::{GeneralCategory, GeneralCategoryGroup, UnicodeGeneralCategory as _};

use crate::{parser::Basin, syntax_kind::SyntaxKind};

/// General category class rejected inside backtick-quoted identifiers.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum ForbiddenCharClass {
    Control,
    Format,
    PrivateUse,
    Unassigned,
}

/// Token-level lexical failure carried on an [`SyntaxKind::InvalidToken`].
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum LexError {
    /// Empty backtick-quoted identifier (```` `` ````).
    EmptyQuotedIdent,
    /// Backtick-quoted identifier reaching EOF without a closing `` ` ``.
    UnterminatedQuotedIdent,
    /// Apostrophe (`'`) inside a backtick-quoted identifier.
    QuotedIdentApostrophe { offending: TextRange },
    /// Whitespace or separator character inside a backtick-quoted identifier.
    QuotedIdentWhitespace { offending: TextRange },
    /// Forbidden Unicode category (`Cc`, `Cf`, `Co`, or `Cn`) inside a backtick-quoted identifier.
    QuotedIdentForbiddenChar {
        offending: TextRange,
        class: ForbiddenCharClass,
    },
    /// Bare apostrophe (`'`), reserved for compiler-internal identifiers.
    ReservedApostrophe,
    /// Character that cannot begin any Basin token.
    UnrecognizedCharacter,
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) struct Token {
    pub kind: SyntaxKind,
    pub range: TextRange,
    pub error: Option<LexError>,
}

impl hashql_syntax_core::lexer::Token<Basin> for Token {
    type Error = LexError;

    #[inline]
    fn kind(self) -> SyntaxKind {
        self.kind
    }

    #[inline]
    fn range(self) -> TextRange {
        self.range
    }

    #[inline]
    fn error(self) -> Option<LexError> {
        self.error
    }
}

#[expect(
    clippy::cast_possible_truncation,
    reason = "Lexer::new asserts source length fits in u32"
)]
#[inline]
const fn text_range(start: usize, end: usize) -> TextRange {
    TextRange::new(TextSize::new(start as u32), TextSize::new(end as u32))
}

/// Reports whether `char` belongs to the non-ASCII bare symbol class (`\p{Sm} | \p{So}` minus
/// `XID_Start`).
#[inline]
pub(crate) fn is_bare_unicode_symbol(char: char) -> bool {
    !char.is_ascii()
        && !char.is_xid_start()
        && matches!(
            char.general_category(),
            GeneralCategory::MathSymbol | GeneralCategory::OtherSymbol
        )
}

#[inline]
const fn is_non_slash_ascii_symbol(byte: u8) -> bool {
    matches!(
        byte,
        b'#' | b'$' | b'%' | b'*' | b'+' | b'@' | b'\\' | b'^' | b'~'
    )
}

#[inline]
const fn is_non_structural_ascii_symbol(byte: u8) -> bool {
    is_non_slash_ascii_symbol(byte) || byte == b'/'
}

#[inline]
const fn is_ascii_ident_continue(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

#[inline]
const fn is_valid_quoted_ascii(byte: u8) -> bool {
    matches!(byte, 0x21..=0x7E) && byte != b'\'' && byte != b'`'
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "backtick-quoted identifiers reject only the four forbidden Unicode general \
              categories"
)]
fn classify_quoted_forbidden(char: char) -> Option<ForbiddenCharClass> {
    match char.general_category() {
        GeneralCategory::Control => Some(ForbiddenCharClass::Control),
        GeneralCategory::Format => Some(ForbiddenCharClass::Format),
        GeneralCategory::PrivateUse => Some(ForbiddenCharClass::PrivateUse),
        GeneralCategory::Unassigned => Some(ForbiddenCharClass::Unassigned),
        _ => None,
    }
}

// Store rare `LexError` payloads in `extras` so the happy-path token result stays 2 bytes and
// returns in registers rather than writing a 16-byte stack slot on every token.
#[derive(Debug, Copy, Clone, PartialEq, Eq, logos::Logos)]
#[logos(extras = Option<LexError>)]
enum LexToken {
    #[regex(r"[ \t\r\n]+")]
    Whitespace,
    #[token("//", lex_line_comment)]
    LineComment,
    #[token("`", lex_quoted_ident)]
    QuotedIdent,
    #[token("(")]
    LParen,
    #[token(")")]
    RParen,
    #[token("[")]
    LBracket,
    #[token("]")]
    RBracket,
    #[token("{")]
    LBrace,
    #[token("}")]
    RBrace,
    #[token(",")]
    Comma,
    #[token(";")]
    Semicolon,
    #[token(".")]
    Dot,
    #[token("<")]
    LAngle,
    #[token(">")]
    RAngle,
    #[token("|")]
    Pipe,
    #[token("&")]
    Amp,
    #[token("!")]
    Bang,
    #[token("?")]
    Question,
    #[token("-")]
    Minus,
    #[token("=")]
    Eq,
    #[regex(r"[0-9]+")]
    Integer,
    #[regex(r"[A-Za-z][A-Za-z0-9_]*", finish_ascii_ident)]
    #[regex(r"_[A-Za-z0-9_]+", finish_ascii_ident)]
    Ident,
    #[token("_", lex_underscore)]
    #[token(":", lex_colon)]
    #[regex(r"[^\x00-\x7F]", lex_non_ascii)]
    Dynamic(SyntaxKind),
    #[regex(r"[#$%*+@\\^~]+", finish_non_slash_symbol)]
    #[token("/", finish_slash_symbol)]
    Symbol,
    #[token("'", lex_reserved_apostrophe)]
    InvalidToken,
}

impl LexToken {
    #[inline]
    const fn into_syntax_kind(self) -> SyntaxKind {
        match self {
            Self::Whitespace => SyntaxKind::Whitespace,
            Self::LineComment => SyntaxKind::LineComment,
            Self::QuotedIdent => SyntaxKind::QuotedIdent,
            Self::LParen => SyntaxKind::LParen,
            Self::RParen => SyntaxKind::RParen,
            Self::LBracket => SyntaxKind::LBracket,
            Self::RBracket => SyntaxKind::RBracket,
            Self::LBrace => SyntaxKind::LBrace,
            Self::RBrace => SyntaxKind::RBrace,
            Self::Comma => SyntaxKind::Comma,
            Self::Semicolon => SyntaxKind::Semicolon,
            Self::Dot => SyntaxKind::Dot,
            Self::LAngle => SyntaxKind::LAngle,
            Self::RAngle => SyntaxKind::RAngle,
            Self::Pipe => SyntaxKind::Pipe,
            Self::Amp => SyntaxKind::Amp,
            Self::Bang => SyntaxKind::Bang,
            Self::Question => SyntaxKind::Question,
            Self::Minus => SyntaxKind::Minus,
            Self::Eq => SyntaxKind::Eq,
            Self::Integer => SyntaxKind::Integer,
            Self::Ident => SyntaxKind::Ident,
            Self::Dynamic(kind) => kind,
            Self::Symbol => SyntaxKind::Symbol,
            Self::InvalidToken => SyntaxKind::InvalidToken,
        }
    }
}

// Keep callback bodies out-of-line so logos's generated `_get_action` dispatcher stays small
// enough to inline into each DFA state and constant-fold its leaf match.
#[cold]
#[inline(never)]
fn scan_ident_tail(lexer: &mut logos::Lexer<'_, LexToken>) {
    let remainder = lexer.remainder();
    let bytes = remainder.as_bytes();
    let mut offset = 0;

    loop {
        while offset < bytes.len() && is_ascii_ident_continue(bytes[offset]) {
            offset += 1;
        }

        match &bytes[offset..] {
            [] => break,
            [next, ..] if next.is_ascii() => break,
            _ => {}
        }

        let Some(char) = remainder[offset..].chars().next() else {
            break;
        };

        if char.is_xid_continue() {
            offset += char.len_utf8();
        } else {
            break;
        }
    }

    lexer.bump(offset);
}

#[inline]
fn finish_ascii_ident(lexer: &mut logos::Lexer<'_, LexToken>) {
    if let [next, ..] = lexer.remainder().as_bytes()
        && !next.is_ascii()
    {
        scan_ident_tail(lexer);
    }
}

#[cold]
#[inline(never)]
fn lex_underscore_unicode(lexer: &mut logos::Lexer<'_, LexToken>) -> SyntaxKind {
    let Some(char) = lexer.remainder().chars().next() else {
        return SyntaxKind::Underscore;
    };

    if char.is_xid_continue() {
        lexer.bump(char.len_utf8());
        scan_ident_tail(lexer);
        SyntaxKind::Ident
    } else {
        SyntaxKind::Underscore
    }
}

#[inline]
fn lex_underscore(lexer: &mut logos::Lexer<'_, LexToken>) -> SyntaxKind {
    if let [next, ..] = lexer.remainder().as_bytes()
        && !next.is_ascii()
    {
        return lex_underscore_unicode(lexer);
    }

    SyntaxKind::Underscore
}

/// Lexes `:` or `::` from a run of colons.
///
/// A run pairs up from the left into `::` tokens, except that exactly three remaining colons
/// read as `:` followed by `::`. A field or constraint separator can then sit directly before a
/// rooted path, as in `(field:::Root)`.
#[inline]
fn lex_colon(lexer: &mut logos::Lexer<'_, LexToken>) -> SyntaxKind {
    match lexer.remainder().as_bytes() {
        [b':', b':', b':', ..] => {}
        [b':', b':', ..] => return SyntaxKind::Colon,
        [b':', ..] => {}
        _ => return SyntaxKind::Colon,
    }

    lexer.bump(1);
    SyntaxKind::ColonColon
}

#[cold]
#[inline(never)]
fn scan_symbol_tail(lexer: &mut logos::Lexer<'_, LexToken>) {
    let remainder = lexer.remainder();
    let bytes = remainder.as_bytes();
    let mut offset = 0;

    while offset < bytes.len() {
        let byte = bytes[offset];
        if byte.is_ascii() {
            if !is_non_structural_ascii_symbol(byte) {
                break;
            }

            // Stop before `//` so line comments start cleanly after an operator such as `+//`.
            if bytes[offset..].starts_with(b"//") {
                break;
            }

            offset += 1;
        } else {
            let Some(char) = remainder[offset..].chars().next() else {
                break;
            };

            if is_bare_unicode_symbol(char) {
                offset += char.len_utf8();
            } else {
                break;
            }
        }
    }

    lexer.bump(offset);
}

#[inline]
fn finish_non_slash_symbol(lexer: &mut logos::Lexer<'_, LexToken>) {
    if let [next, ..] = lexer.remainder().as_bytes()
        && (*next == b'/' || !next.is_ascii())
    {
        scan_symbol_tail(lexer);
    }
}

#[inline]
fn finish_slash_symbol(lexer: &mut logos::Lexer<'_, LexToken>) {
    if let [next, ..] = lexer.remainder().as_bytes()
        && (is_non_slash_ascii_symbol(*next) || !next.is_ascii())
    {
        scan_symbol_tail(lexer);
    }
}

#[cold]
#[inline(never)]
fn lex_non_ascii(lexer: &mut logos::Lexer<'_, LexToken>) -> Result<SyntaxKind, ()> {
    let Some(char) = lexer.slice().chars().next() else {
        return Err(());
    };

    if char.is_xid_start() {
        scan_ident_tail(lexer);
        return Ok(SyntaxKind::Ident);
    }

    if is_bare_unicode_symbol(char) {
        scan_symbol_tail(lexer);
        return Ok(SyntaxKind::Symbol);
    }

    Err(())
}

#[inline(never)]
fn lex_line_comment(lexer: &mut logos::Lexer<'_, LexToken>) {
    let remainder = lexer.remainder().as_bytes();
    let len = memchr::memchr2(b'\n', b'\r', remainder).unwrap_or(remainder.len());
    lexer.bump(len);
}

#[inline(never)]
fn lex_quoted_ident(lexer: &mut logos::Lexer<'_, LexToken>) -> bool {
    let start = lexer.span().start;
    let remainder = lexer.remainder();
    let bytes = remainder.as_bytes();
    let mut offset = 0;

    while offset < bytes.len() && is_valid_quoted_ascii(bytes[offset]) {
        offset += 1;
    }

    if let [b'`', ..] = &bytes[offset..]
        && offset > 0
    {
        lexer.bump(offset + 1);

        return true;
    }

    let mut first_error: Option<LexError> = None;

    while let Some(char) = remainder[offset..].chars().next() {
        let char_start = offset;
        let char_len = char.len_utf8();
        offset += char_len;

        if char == '`' {
            lexer.bump(offset);
            if char_start == 0 {
                lexer.extras = Some(LexError::EmptyQuotedIdent);
                return false;
            }
            if let Some(error) = first_error {
                lexer.extras = Some(error);
                return false;
            }
            return true;
        }

        if first_error.is_none() {
            let offending = text_range(start + 1 + char_start, start + 1 + offset);
            first_error = if char == '\'' {
                Some(LexError::QuotedIdentApostrophe { offending })
            } else if char.is_whitespace()
                || char.general_category_group() == GeneralCategoryGroup::Separator
            {
                Some(LexError::QuotedIdentWhitespace { offending })
            } else {
                classify_quoted_forbidden(char)
                    .map(|class| LexError::QuotedIdentForbiddenChar { offending, class })
            };
        }
    }

    lexer.bump(offset);
    lexer.extras = Some(LexError::UnterminatedQuotedIdent);

    false
}

const fn lex_reserved_apostrophe(lexer: &mut logos::Lexer<'_, LexToken>) -> bool {
    lexer.extras = Some(LexError::ReservedApostrophe);

    false
}

/// Streaming lexer for Basin source text.
pub(crate) struct Lexer<'source> {
    eof: TextSize,
    inner: logos::Lexer<'source, LexToken>,
}

impl<'source> Lexer<'source> {
    /// Creates a streaming lexer over `source`.
    ///
    /// # Panics
    ///
    /// Panics if `source.len()` exceeds `u32::MAX` bytes.
    #[must_use]
    pub(crate) fn new(source: &'source str) -> Self {
        Self {
            eof: assert_source_len(source),
            inner: logos::Lexer::new(source),
        }
    }
}

impl<'source> hashql_syntax_core::lexer::Lexer<'source, Basin> for Lexer<'source> {
    type Token = Token;

    #[inline]
    fn source(&self) -> &'source str {
        self.inner.source()
    }

    #[inline]
    fn eof_offset(&self) -> TextSize {
        self.eof
    }

    fn next_token(&mut self) -> Option<Token> {
        let result = self.inner.next()?;
        let span = self.inner.span();
        let range = text_range(span.start, span.end);

        let token = match result {
            Ok(token) => Token {
                kind: token.into_syntax_kind(),
                range,
                error: None,
            },
            Err(()) => Token {
                kind: SyntaxKind::InvalidToken,
                range,
                error: Some(
                    self.inner
                        .extras
                        .take()
                        .unwrap_or(LexError::UnrecognizedCharacter),
                ),
            },
        };

        Some(token)
    }
}

#[cfg(test)]
mod tests {
    use alloc::{vec, vec::Vec};

    use hashql_syntax_core::lexer::Lexer as _;
    use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory as _};

    use super::{LexError, LexToken, Lexer, classify_quoted_forbidden, is_valid_quoted_ascii};
    use crate::syntax_kind::SyntaxKind;

    fn lex_kinds(source: &str) -> Vec<(SyntaxKind, &str, Option<LexError>)> {
        let mut lexer = Lexer::new(source);
        let mut tokens = Vec::new();
        while let Some(token) = lexer.next_token() {
            let start = usize::from(token.range.start());
            let end = usize::from(token.range.end());
            tokens.push((token.kind, &source[start..end], token.error));
        }
        tokens
    }

    #[test]
    fn quoted_ascii_fast_path() {
        for byte in 0_u8..=127 {
            let char = char::from(byte);
            let allowed_by_rules = char != '`'
                && char != '\''
                && !char.is_whitespace()
                && char.general_category_group() != GeneralCategoryGroup::Separator
                && classify_quoted_forbidden(char).is_none();
            assert_eq!(
                is_valid_quoted_ascii(byte),
                allowed_by_rules,
                "ASCII byte 0x{byte:02X} mismatch between fast path and Unicode rules",
            );
        }
    }

    #[test]
    fn symbol_comment_and_unicode_boundaries() {
        assert_eq!(
            lex_kinds("+// hi"),
            vec![
                (SyntaxKind::Symbol, "+", None),
                (SyntaxKind::LineComment, "// hi", None),
            ]
        );
        assert_eq!(
            lex_kinds("+/+// hi"),
            vec![
                (SyntaxKind::Symbol, "+/+", None),
                (SyntaxKind::LineComment, "// hi", None),
            ]
        );
        assert_eq!(
            lex_kinds("/+//"),
            vec![
                (SyntaxKind::Symbol, "/+", None),
                (SyntaxKind::LineComment, "//", None),
            ]
        );
        assert_eq!(
            lex_kinds("+\u{2295}// hi"),
            vec![
                (SyntaxKind::Symbol, "+\u{2295}", None),
                (SyntaxKind::LineComment, "// hi", None),
            ]
        );
        assert_eq!(
            lex_kinds("\u{2295}/a"),
            vec![
                (SyntaxKind::Symbol, "\u{2295}/", None),
                (SyntaxKind::Ident, "a", None),
            ]
        );
        assert_eq!(
            lex_kinds("+\u{2118}"),
            vec![
                (SyntaxKind::Symbol, "+", None),
                (SyntaxKind::Ident, "\u{2118}", None),
            ]
        );
        assert_eq!(
            lex_kinds("_\u{03B1} _\u{2295} _1 foo\u{03B1}123\u{03B2}"),
            vec![
                (SyntaxKind::Ident, "_\u{03B1}", None),
                (SyntaxKind::Whitespace, " ", None),
                (SyntaxKind::Underscore, "_", None),
                (SyntaxKind::Symbol, "\u{2295}", None),
                (SyntaxKind::Whitespace, " ", None),
                (SyntaxKind::Ident, "_1", None),
                (SyntaxKind::Whitespace, " ", None),
                (SyntaxKind::Ident, "foo\u{03B1}123\u{03B2}", None),
            ]
        );
        assert_eq!(
            lex_kinds("\u{2026} '"),
            vec![
                (
                    SyntaxKind::InvalidToken,
                    "\u{2026}",
                    Some(LexError::UnrecognizedCharacter),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "'",
                    Some(LexError::ReservedApostrophe),
                ),
            ]
        );
    }

    #[test]
    fn colon_runs() {
        let colons = |source| {
            lex_kinds(source)
                .into_iter()
                .map(|(kind, text, _)| (kind, text))
                .collect::<Vec<_>>()
        };

        assert_eq!(colons(":"), vec![(SyntaxKind::Colon, ":")]);
        assert_eq!(colons("::"), vec![(SyntaxKind::ColonColon, "::")]);
        assert_eq!(
            colons(":::"),
            vec![(SyntaxKind::Colon, ":"), (SyntaxKind::ColonColon, "::")]
        );
        assert_eq!(
            colons("::::"),
            vec![
                (SyntaxKind::ColonColon, "::"),
                (SyntaxKind::ColonColon, "::")
            ]
        );
        assert_eq!(
            colons(":::::"),
            vec![
                (SyntaxKind::ColonColon, "::"),
                (SyntaxKind::Colon, ":"),
                (SyntaxKind::ColonColon, "::"),
            ]
        );
        assert_eq!(
            colons(": ::a"),
            vec![
                (SyntaxKind::Colon, ":"),
                (SyntaxKind::Whitespace, " "),
                (SyntaxKind::ColonColon, "::"),
                (SyntaxKind::Ident, "a"),
            ]
        );
    }

    #[test]
    fn lex_token_result_layout() {
        assert!(core::mem::size_of::<Result<LexToken, ()>>() <= 2);
    }
}
