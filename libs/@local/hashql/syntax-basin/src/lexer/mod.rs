use core::fmt::{self, Debug};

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

/// Token-level lexical failure classified from an [`SyntaxKind::InvalidToken`].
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
pub(crate) struct TokenError;

// Packed version of a `TextRange`, which ensures that the start and end are given through a single
// register, instead of spilling through an indirect stack slot with mismatched load/store widths.
#[derive(Copy, Clone, PartialEq, Eq)]
struct TokenTextRange(u64);

impl TokenTextRange {
    #[inline]
    fn from_range(range: TextRange) -> Self {
        let start = u64::from(u32::from(range.start()));
        let end = u64::from(u32::from(range.end()));

        Self(start | (end << 32))
    }

    #[expect(
        clippy::cast_possible_truncation,
        reason = "low and high 32-bit halves hold the original u32 TextSize offsets"
    )]
    #[inline]
    const fn to_range(self) -> TextRange {
        let start = TextSize::new(self.0 as u32);
        let end = TextSize::new((self.0 >> 32) as u32);

        TextRange::new(start, end)
    }
}

impl Debug for TokenTextRange {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        Debug::fmt(&self.to_range(), fmt)
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) struct Token {
    kind: SyntaxKind,
    range: TokenTextRange,
}

impl Token {
    #[inline]
    pub(crate) fn new(kind: SyntaxKind, range: TextRange) -> Self {
        Self {
            kind,
            range: TokenTextRange::from_range(range),
        }
    }
}

impl hashql_syntax_core::lexer::Token<Basin> for Token {
    type Error = TokenError;

    #[inline]
    fn kind(self) -> SyntaxKind {
        self.kind
    }

    #[inline]
    fn range(self) -> TextRange {
        self.range.to_range()
    }

    #[inline]
    fn error(self) -> Option<TokenError> {
        (self.kind == SyntaxKind::InvalidToken).then_some(TokenError)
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

fn classify_quoted_char_error(char: char, offending: TextRange) -> Option<LexError> {
    if char == '\'' {
        Some(LexError::QuotedIdentApostrophe { offending })
    } else if char.is_whitespace()
        || char.general_category_group() == GeneralCategoryGroup::Separator
    {
        Some(LexError::QuotedIdentWhitespace { offending })
    } else {
        classify_quoted_forbidden(char)
            .map(|class| LexError::QuotedIdentForbiddenChar { offending, class })
    }
}

/// Classifies the lexical failure for an [`SyntaxKind::InvalidToken`] from its source slice.
#[cold]
#[inline(never)]
pub(crate) fn classify_lex_error(range: TextRange, slice: &str) -> LexError {
    if slice == "'" {
        return LexError::ReservedApostrophe;
    }

    if let Some(rest) = slice.strip_prefix('`') {
        let Some(inner) = rest.strip_suffix('`') else {
            return LexError::UnterminatedQuotedIdent;
        };

        if inner.is_empty() {
            return LexError::EmptyQuotedIdent;
        }

        let start = usize::from(range.start()) + 1;
        for (offset, char) in inner.char_indices() {
            let offending = text_range(start + offset, start + offset + char.len_utf8());
            if let Some(error) = classify_quoted_char_error(char, offending) {
                return error;
            }
        }
    }

    LexError::UnrecognizedCharacter
}

// Keep callback bodies out-of-line so logos's generated `_get_action` dispatcher remains small
// enough to inline into each DFA state and constant-fold its leaf match.
#[cold]
#[inline(never)]
fn scan_ident_tail(lexer: &mut logos::Lexer<'_, SyntaxKind>) {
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
pub(crate) fn finish_ascii_ident(lexer: &mut logos::Lexer<'_, SyntaxKind>) {
    if let [next, ..] = lexer.remainder().as_bytes()
        && !next.is_ascii()
    {
        scan_ident_tail(lexer);
    }
}

#[cold]
#[inline(never)]
fn lex_underscore_unicode(lexer: &mut logos::Lexer<'_, SyntaxKind>) -> SyntaxKind {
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
pub(crate) fn lex_underscore(lexer: &mut logos::Lexer<'_, SyntaxKind>) -> SyntaxKind {
    if let [next, ..] = lexer.remainder().as_bytes()
        && !next.is_ascii()
    {
        return lex_underscore_unicode(lexer);
    }

    SyntaxKind::Underscore
}

// Pair colons from the left into `::`, except that exactly three remaining colons split as `:`
// then `::` so a field or constraint separator can precede a rooted path, as in `(field:::Root)`.
#[inline]
pub(crate) fn lex_colon(lexer: &mut logos::Lexer<'_, SyntaxKind>) -> SyntaxKind {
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
fn scan_symbol_tail(lexer: &mut logos::Lexer<'_, SyntaxKind>) {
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
pub(crate) fn finish_non_slash_symbol(lexer: &mut logos::Lexer<'_, SyntaxKind>) {
    if let [next, ..] = lexer.remainder().as_bytes()
        && (*next == b'/' || !next.is_ascii())
    {
        scan_symbol_tail(lexer);
    }
}

#[inline]
pub(crate) fn finish_slash_symbol(lexer: &mut logos::Lexer<'_, SyntaxKind>) {
    if let [next, ..] = lexer.remainder().as_bytes()
        && (is_non_slash_ascii_symbol(*next) || !next.is_ascii())
    {
        scan_symbol_tail(lexer);
    }
}

#[cold]
#[inline(never)]
pub(crate) fn lex_non_ascii(lexer: &mut logos::Lexer<'_, SyntaxKind>) -> SyntaxKind {
    let Some(char) = lexer.slice().chars().next() else {
        return SyntaxKind::InvalidToken;
    };

    if char.is_xid_start() {
        scan_ident_tail(lexer);
        return SyntaxKind::Ident;
    }

    if is_bare_unicode_symbol(char) {
        scan_symbol_tail(lexer);
        return SyntaxKind::Symbol;
    }

    SyntaxKind::InvalidToken
}

#[inline(never)]
pub(crate) fn lex_line_comment(lexer: &mut logos::Lexer<'_, SyntaxKind>) {
    let remainder = lexer.remainder().as_bytes();
    let len = memchr::memchr2(b'\n', b'\r', remainder).unwrap_or(remainder.len());
    lexer.bump(len);
}

#[inline(never)]
pub(crate) fn lex_quoted_ident(lexer: &mut logos::Lexer<'_, SyntaxKind>) -> SyntaxKind {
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
        return SyntaxKind::QuotedIdent;
    }

    let mut valid = true;

    while let Some(char) = remainder[offset..].chars().next() {
        let char_start = offset;
        offset += char.len_utf8();

        if char == '`' {
            lexer.bump(offset);
            return if valid && char_start > 0 {
                SyntaxKind::QuotedIdent
            } else {
                SyntaxKind::InvalidToken
            };
        }

        if valid && classify_quoted_char_error(char, TextRange::empty(TextSize::new(0))).is_some() {
            valid = false;
        }
    }

    lexer.bump(offset);
    SyntaxKind::InvalidToken
}

pub(crate) struct Lexer<'source> {
    eof: TextSize,
    inner: logos::Lexer<'source, SyntaxKind>,
}

impl<'source> Lexer<'source> {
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

    #[inline]
    fn fork_at(&self, offset: TextSize) -> Self {
        let mut inner = logos::Lexer::new(self.inner.source());
        inner.bump(usize::from(offset));

        Self {
            eof: self.eof,
            inner,
        }
    }

    #[inline]
    fn next_token(&mut self) -> Option<Token> {
        let kind = self.inner.next()?.unwrap_or(SyntaxKind::InvalidToken);
        let span = self.inner.span();

        Some(Token::new(kind, text_range(span.start, span.end)))
    }
}

#[cfg(test)]
mod tests {
    use alloc::{vec, vec::Vec};
    use core::mem::size_of;

    use hashql_syntax_core::lexer::{Lexer as _, Token as _};
    use text_size::{TextRange, TextSize};
    use unicode_properties::{GeneralCategoryGroup, UnicodeGeneralCategory as _};

    use super::{
        ForbiddenCharClass, LexError, Lexer, Token, TokenError, classify_lex_error,
        classify_quoted_forbidden, is_valid_quoted_ascii,
    };
    use crate::syntax_kind::SyntaxKind;

    fn lex_kinds(source: &str) -> Vec<(SyntaxKind, &str, Option<LexError>)> {
        let mut lexer = Lexer::new(source);
        let mut tokens = Vec::new();
        while let Some(token) = lexer.next_token() {
            let range = token.range();
            let start = usize::from(range.start());
            let end = usize::from(range.end());
            let slice = &source[start..end];
            let error = token
                .error()
                .map(|TokenError| classify_lex_error(range, slice));
            tokens.push((token.kind(), slice, error));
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
    fn invalid_token_classification() {
        assert_eq!(
            lex_kinds("`` `a'b` `a b` `a\u{0000}b` `a\u{200B}b` `a\u{E000}b` `a\u{0378}b` `a b"),
            vec![
                (
                    SyntaxKind::InvalidToken,
                    "``",
                    Some(LexError::EmptyQuotedIdent),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a'b`",
                    Some(LexError::QuotedIdentApostrophe {
                        offending: TextRange::new(5.into(), 6.into()),
                    }),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a b`",
                    Some(LexError::QuotedIdentWhitespace {
                        offending: TextRange::new(11.into(), 12.into()),
                    }),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a\u{0000}b`",
                    Some(LexError::QuotedIdentForbiddenChar {
                        offending: TextRange::new(17.into(), 18.into()),
                        class: ForbiddenCharClass::Control,
                    }),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a\u{200B}b`",
                    Some(LexError::QuotedIdentForbiddenChar {
                        offending: TextRange::new(23.into(), 26.into()),
                        class: ForbiddenCharClass::Format,
                    }),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a\u{E000}b`",
                    Some(LexError::QuotedIdentForbiddenChar {
                        offending: TextRange::new(31.into(), 34.into()),
                        class: ForbiddenCharClass::PrivateUse,
                    }),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a\u{0378}b`",
                    Some(LexError::QuotedIdentForbiddenChar {
                        offending: TextRange::new(39.into(), 41.into()),
                        class: ForbiddenCharClass::Unassigned,
                    }),
                ),
                (SyntaxKind::Whitespace, " ", None),
                (
                    SyntaxKind::InvalidToken,
                    "`a b",
                    Some(LexError::UnterminatedQuotedIdent),
                ),
            ]
        );
    }

    #[test]
    fn fork_at_preserves_full_source_ranges() {
        let source = "foo // cmt\n  bar";
        let lexer = Lexer::new(source);
        let mut forked = lexer.fork_at(TextSize::new(4));

        assert_eq!(
            forked.next_token(),
            Some(Token::new(
                SyntaxKind::LineComment,
                TextRange::new(4.into(), 10.into()),
            ))
        );
        assert_eq!(
            forked.next_token(),
            Some(Token::new(
                SyntaxKind::Whitespace,
                TextRange::new(10.into(), 13.into()),
            ))
        );
        assert_eq!(
            forked.next_token(),
            Some(Token::new(
                SyntaxKind::Ident,
                TextRange::new(13.into(), 16.into()),
            ))
        );
        assert_eq!(forked.next_token(), None);
    }

    #[test]
    fn token_layout_sizes() {
        assert_eq!(size_of::<Result<SyntaxKind, ()>>(), 1);
        assert_eq!(size_of::<Token>(), 16);
        assert_eq!(size_of::<Option<Token>>(), 16);
    }
}
