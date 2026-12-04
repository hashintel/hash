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

/// Reports whether `ch` belongs to the non-ASCII bare symbol class (`\p{Sm} | \p{So}` minus
/// `XID_Start`).
#[inline]
pub(crate) fn is_bare_unicode_symbol(ch: char) -> bool {
    !ch.is_ascii()
        && !unicode_ident::is_xid_start(ch)
        && matches!(
            ch.general_category(),
            GeneralCategory::MathSymbol | GeneralCategory::OtherSymbol
        )
}

#[inline]
const fn is_non_structural_ascii_symbol(byte: u8) -> bool {
    matches!(
        byte,
        b'#' | b'$' | b'%' | b'*' | b'+' | b'/' | b'@' | b'\\' | b'^' | b'~'
    )
}

#[inline]
const fn is_ascii_whitespace(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t' | b'\r' | b'\n')
}

#[inline]
const fn is_ascii_ident_continue(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

#[expect(
    clippy::wildcard_enum_match_arm,
    reason = "backtick-quoted identifiers reject only the four forbidden Unicode general \
              categories"
)]
fn classify_quoted_forbidden(ch: char) -> Option<ForbiddenCharClass> {
    match ch.general_category() {
        GeneralCategory::Control => Some(ForbiddenCharClass::Control),
        GeneralCategory::Format => Some(ForbiddenCharClass::Format),
        GeneralCategory::PrivateUse => Some(ForbiddenCharClass::PrivateUse),
        GeneralCategory::Unassigned => Some(ForbiddenCharClass::Unassigned),
        _ => None,
    }
}

/// Streaming lexer for Basin source text.
pub(crate) struct Lexer<'source> {
    source: &'source str,
    eof: TextSize,
    offset: usize,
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
            source,
            eof: assert_source_len(source),
            offset: 0,
        }
    }

    #[expect(
        clippy::string_slice,
        reason = "lexer offset always sits on a UTF-8 boundary of `source`"
    )]
    #[inline]
    fn remaining(&self) -> &'source str {
        &self.source[self.offset..]
    }

    #[inline]
    fn remaining_bytes(&self) -> &'source [u8] {
        &self.source.as_bytes()[self.offset..]
    }

    #[expect(
        clippy::cast_possible_truncation,
        reason = "Lexer::new asserts source length fits in u32"
    )]
    #[inline]
    const fn text_range(start: usize, end: usize) -> TextRange {
        TextRange::new(TextSize::new(start as u32), TextSize::new(end as u32))
    }

    const fn scan_whitespace(&mut self) -> Token {
        let start = self.offset;
        let bytes = self.source.as_bytes();
        while self.offset < bytes.len() && is_ascii_whitespace(bytes[self.offset]) {
            self.offset += 1;
        }
        Token {
            kind: SyntaxKind::Whitespace,
            range: Self::text_range(start, self.offset),
            error: None,
        }
    }

    const fn scan_line_comment(&mut self) -> Token {
        let start = self.offset;
        let bytes = self.source.as_bytes();
        self.offset += 2;
        while self.offset < bytes.len() && !matches!(bytes[self.offset], b'\n' | b'\r') {
            self.offset += 1;
        }
        Token {
            kind: SyntaxKind::LineComment,
            range: Self::text_range(start, self.offset),
            error: None,
        }
    }

    const fn scan_integer(&mut self) -> Token {
        let start = self.offset;
        let bytes = self.source.as_bytes();
        while self.offset < bytes.len() && bytes[self.offset].is_ascii_digit() {
            self.offset += 1;
        }
        Token {
            kind: SyntaxKind::Integer,
            range: Self::text_range(start, self.offset),
            error: None,
        }
    }

    fn scan_ident_continue(&mut self) {
        let bytes = self.source.as_bytes();
        loop {
            while self.offset < bytes.len() && is_ascii_ident_continue(bytes[self.offset]) {
                self.offset += 1;
            }
            let Some(&next) = bytes.get(self.offset) else {
                break;
            };
            if next.is_ascii() {
                break;
            }
            let Some(ch) = self.remaining().chars().next() else {
                break;
            };
            if unicode_ident::is_xid_continue(ch) {
                self.offset += ch.len_utf8();
            } else {
                break;
            }
        }
    }

    fn scan_symbol(&mut self) -> Token {
        let start = self.offset;
        let bytes = self.source.as_bytes();
        while self.offset < bytes.len() {
            let byte = bytes[self.offset];
            if byte.is_ascii() {
                if !is_non_structural_ascii_symbol(byte) {
                    break;
                }
                // Stop before `//` so line comments start cleanly after an operator such as `+//`.
                if byte == b'/' && bytes.get(self.offset + 1) == Some(&b'/') {
                    break;
                }
                self.offset += 1;
            } else {
                let Some(ch) = self.remaining().chars().next() else {
                    break;
                };
                if is_bare_unicode_symbol(ch) {
                    self.offset += ch.len_utf8();
                } else {
                    break;
                }
            }
        }
        Token {
            kind: SyntaxKind::Symbol,
            range: Self::text_range(start, self.offset),
            error: None,
        }
    }

    fn scan_quoted_ident(&mut self) -> Token {
        let start = self.offset;
        // Skip opening backtick.
        self.offset += 1;

        let mut first_error: Option<LexError> = None;

        while let Some(ch) = self.remaining().chars().next() {
            let char_start = self.offset;
            let char_len = ch.len_utf8();
            self.offset += char_len;

            if ch == '`' {
                let range = Self::text_range(start, self.offset);
                if char_start == start + 1 {
                    return Token {
                        kind: SyntaxKind::InvalidToken,
                        range,
                        error: Some(LexError::EmptyQuotedIdent),
                    };
                }
                if let Some(error) = first_error {
                    return Token {
                        kind: SyntaxKind::InvalidToken,
                        range,
                        error: Some(error),
                    };
                }
                return Token {
                    kind: SyntaxKind::QuotedIdent,
                    range,
                    error: None,
                };
            }

            if first_error.is_none() {
                let offending = Self::text_range(char_start, self.offset);
                first_error = if ch == '\'' {
                    Some(LexError::QuotedIdentApostrophe { offending })
                } else if ch.is_whitespace()
                    || ch.general_category_group() == GeneralCategoryGroup::Separator
                {
                    Some(LexError::QuotedIdentWhitespace { offending })
                } else {
                    classify_quoted_forbidden(ch)
                        .map(|class| LexError::QuotedIdentForbiddenChar { offending, class })
                };
            }
        }

        Token {
            kind: SyntaxKind::InvalidToken,
            range: Self::text_range(start, self.offset),
            error: Some(LexError::UnterminatedQuotedIdent),
        }
    }

    #[inline]
    const fn single_byte(&mut self, kind: SyntaxKind) -> Token {
        let start = self.offset;
        self.offset += 1;
        Token {
            kind,
            range: Self::text_range(start, self.offset),
            error: None,
        }
    }

    fn scan_ascii_ident(&mut self) -> Token {
        let start = self.offset;
        self.offset += 1;
        self.scan_ident_continue();
        Token {
            kind: SyntaxKind::Ident,
            range: Self::text_range(start, self.offset),
            error: None,
        }
    }

    fn scan_underscore_or_ident(&mut self) -> Token {
        let start = self.offset;
        self.offset += 1;
        let continues = match self.remaining_bytes().first() {
            Some(&next) if next.is_ascii() => is_ascii_ident_continue(next),
            Some(_) => self
                .remaining()
                .chars()
                .next()
                .is_some_and(unicode_ident::is_xid_continue),
            None => false,
        };
        if continues {
            self.scan_ident_continue();
            Token {
                kind: SyntaxKind::Ident,
                range: Self::text_range(start, self.offset),
                error: None,
            }
        } else {
            Token {
                kind: SyntaxKind::Underscore,
                range: Self::text_range(start, self.offset),
                error: None,
            }
        }
    }

    fn scan_ascii(&mut self, byte: u8) -> Token {
        match byte {
            b' ' | b'\t' | b'\r' | b'\n' => self.scan_whitespace(),
            b'/' if self.remaining_bytes().get(1) == Some(&b'/') => self.scan_line_comment(),
            b'`' => self.scan_quoted_ident(),
            b'(' => self.single_byte(SyntaxKind::LParen),
            b')' => self.single_byte(SyntaxKind::RParen),
            b'[' => self.single_byte(SyntaxKind::LBracket),
            b']' => self.single_byte(SyntaxKind::RBracket),
            b'{' => self.single_byte(SyntaxKind::LBrace),
            b'}' => self.single_byte(SyntaxKind::RBrace),
            b',' => self.single_byte(SyntaxKind::Comma),
            b':' => self.single_byte(SyntaxKind::Colon),
            b';' => self.single_byte(SyntaxKind::Semicolon),
            b'.' => self.single_byte(SyntaxKind::Dot),
            b'<' => self.single_byte(SyntaxKind::LAngle),
            b'>' => self.single_byte(SyntaxKind::RAngle),
            b'|' => self.single_byte(SyntaxKind::Pipe),
            b'&' => self.single_byte(SyntaxKind::Amp),
            b'!' => self.single_byte(SyntaxKind::Bang),
            b'?' => self.single_byte(SyntaxKind::Question),
            b'-' => self.single_byte(SyntaxKind::Minus),
            b'=' => self.single_byte(SyntaxKind::Eq),
            b'0'..=b'9' => self.scan_integer(),
            b'A'..=b'Z' | b'a'..=b'z' => self.scan_ascii_ident(),
            b'_' => self.scan_underscore_or_ident(),
            symbol if is_non_structural_ascii_symbol(symbol) => self.scan_symbol(),
            b'\'' => {
                let start = self.offset;
                self.offset += 1;
                Token {
                    kind: SyntaxKind::InvalidToken,
                    range: Self::text_range(start, self.offset),
                    error: Some(LexError::ReservedApostrophe),
                }
            }
            _ => {
                let start = self.offset;
                self.offset += 1;
                Token {
                    kind: SyntaxKind::InvalidToken,
                    range: Self::text_range(start, self.offset),
                    error: Some(LexError::UnrecognizedCharacter),
                }
            }
        }
    }
}

impl<'source> hashql_syntax_core::lexer::Lexer<'source, Basin> for Lexer<'source> {
    type Token = Token;

    #[inline]
    fn source(&self) -> &'source str {
        self.source
    }

    #[inline]
    fn eof_offset(&self) -> TextSize {
        self.eof
    }

    fn next_token(&mut self) -> Option<Token> {
        let &byte = self.remaining_bytes().first()?;
        if byte.is_ascii() {
            return Some(self.scan_ascii(byte));
        }

        let start = self.offset;
        let ch = self.remaining().chars().next()?;
        if unicode_ident::is_xid_start(ch) {
            self.offset += ch.len_utf8();
            self.scan_ident_continue();
            return Some(Token {
                kind: SyntaxKind::Ident,
                range: Self::text_range(start, self.offset),
                error: None,
            });
        }

        if is_bare_unicode_symbol(ch) {
            return Some(self.scan_symbol());
        }

        self.offset += ch.len_utf8();
        Some(Token {
            kind: SyntaxKind::InvalidToken,
            range: Self::text_range(start, self.offset),
            error: Some(LexError::UnrecognizedCharacter),
        })
    }
}
