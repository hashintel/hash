//! Token and streaming lexer traits consumed by [`Parser`](crate::parser::Parser).

use text_size::{TextRange, TextSize};

use crate::Language;

/// Validates that `source` fits within Rowan's `u32` byte-offset limit and returns its end offset.
///
/// # Panics
///
/// Panics if `source.len()` exceeds `u32::MAX` bytes.
#[inline]
#[must_use]
pub fn assert_source_len(source: &str) -> TextSize {
    TextSize::try_from(source.len()).expect("source exceeds u32::MAX bytes")
}

/// Single lexed token carrying its syntax kind, source range, and optional lexical error.
pub trait Token<L>: Copy
where
    L: Language + ?Sized,
{
    /// Lexical error payload attached to malformed tokens.
    type Error;

    /// Returns the token's syntax kind.
    #[must_use]
    fn kind(self) -> L::Syntax;

    /// Returns the token's byte range in the source text.
    #[must_use]
    fn range(self) -> TextRange;

    /// Returns the lexical error recorded on this token, if any.
    #[must_use]
    fn error(self) -> Option<Self::Error>;
}

/// Streaming tokenizer over a borrowed source string.
pub trait Lexer<'source, L>
where
    L: Language + ?Sized,
{
    /// Concrete token produced by this lexer.
    type Token: Token<L>;

    /// Returns the full source text.
    #[must_use]
    fn source(&self) -> &'source str;

    /// Returns the byte offset of the end of input.
    #[inline]
    #[must_use]
    fn eof_offset(&self) -> TextSize {
        assert_source_len(self.source())
    }

    /// Returns the source slice covered by `range`.
    #[expect(
        clippy::string_slice,
        reason = "token ranges produced by a lexer align on UTF-8 boundaries of `source`"
    )]
    #[inline]
    #[must_use]
    fn slice(&self, range: TextRange) -> &'source str {
        &self.source()[usize::from(range.start())..usize::from(range.end())]
    }

    /// Returns a lexer over the same source positioned at byte `offset`.
    ///
    /// # Implementation Note
    ///
    /// Token ranges yielded by the forked lexer must use full-source byte offsets and match the
    /// tokens yielded by advancing from the start of `source` to `offset` when `offset` lies on a
    /// token boundary.
    ///
    /// # Panics
    ///
    /// Panics if `offset` exceeds [`Self::eof_offset`] or does not lie on a UTF-8 character
    /// boundary of [`Self::source`].
    #[must_use]
    fn fork_at(&self, offset: TextSize) -> Self;

    /// Advances the stream and returns the next token, or `None` at end of input.
    ///
    /// # Implementation Note
    ///
    /// Every yielded token must cover a non-empty byte range advancing monotonically through
    /// `source`. Once this method returns `None`, subsequent calls must continue returning `None`.
    fn next_token(&mut self) -> Option<Self::Token>;
}
