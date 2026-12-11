//! Proven single-token lookahead handle borrowing its [`Parser`].

use core::alloc::Allocator;

use rowan::Checkpoint;
use text_size::TextRange;

use super::{Language, LexerToken, Parser};
use crate::lexer::Token as _;

/// Proven lookahead token borrowing its [`Parser`].
///
/// Holding a `PeekToken` guarantees a buffered token in the parser's lookahead slot. Handles
/// returned by [`Parser::peek`] hold a syntactic token after flushing leading trivia, whereas
/// [`Parser::raw_peek`] may borrow a trivia token without flushing. Dropping a handle leaves the
/// token buffered for a later peek. Calling [`PeekToken::commit`] clears the lookahead slot and
/// emits the token into the green tree, reporting any attached lexical error. Non-trivia commits
/// advance [`Parser::last_token_end`].
pub struct PeekToken<'parser, 'source, 'cache, L, A: Allocator>
where
    L: Language + ?Sized,
{
    parser: &'parser mut Parser<'source, 'cache, L, A>,
}

impl<'parser, 'source, 'cache, L, A: Allocator> PeekToken<'parser, 'source, 'cache, L, A>
where
    L: Language + ?Sized,
{
    #[inline]
    pub(super) const fn new(parser: &'parser mut Parser<'source, 'cache, L, A>) -> Self {
        Self { parser }
    }

    /// Returns the buffered token value.
    #[inline]
    #[must_use]
    pub fn token(&self) -> LexerToken<'source, L> {
        self.parser.peeked_token()
    }

    /// Returns the buffered token's [`SyntaxKind`](crate::SyntaxKind).
    #[inline]
    #[must_use]
    pub fn kind(&self) -> L::Syntax {
        self.token().kind()
    }

    /// Returns the buffered token's byte range in the source text.
    #[inline]
    #[must_use]
    pub fn range(&self) -> TextRange {
        self.token().range()
    }

    /// Returns the exact source slice spanned by this token.
    #[inline]
    #[must_use]
    pub fn text(&self) -> &'source str {
        self.parser.slice(self.range())
    }

    /// Returns the full source text.
    #[inline]
    #[must_use]
    pub fn source(&self) -> &'source str {
        self.parser.source()
    }

    /// Returns the byte immediately following this token in the source text, if any.
    #[inline]
    #[must_use]
    pub fn byte_after(&self) -> Option<u8> {
        self.parser.byte_at(self.range().end())
    }

    /// Borrows the underlying language lexer.
    #[inline]
    #[must_use]
    pub const fn lexer(&self) -> &L::Lexer<'source> {
        self.parser.lexer()
    }

    /// Captures a Rowan checkpoint immediately before this token.
    #[inline]
    #[must_use]
    pub fn checkpoint(&self) -> Checkpoint {
        self.parser.checkpoint()
    }

    /// Opens a new green node immediately before this token without flushing trivia.
    #[inline]
    pub fn start_node(&mut self, kind: L::Syntax) {
        self.parser.start_node_raw(kind);
    }

    /// Retroactively opens a green node of `kind` at a previously captured `checkpoint`.
    #[inline]
    pub fn start_node_at(&mut self, checkpoint: Checkpoint, kind: L::Syntax) {
        self.parser.start_node_at(checkpoint, kind);
    }

    /// Appends a diagnostic error to the parser without consuming this token.
    #[inline]
    pub fn push_error(&mut self, error: L::Error<A>) {
        self.parser.push_error(error);
    }
}

impl<'parser, 'source, 'cache, L, A> PeekToken<'parser, 'source, 'cache, L, A>
where
    L: Language + ?Sized,
    A: Allocator + Clone,
{
    /// Emits this token into the open green node (reporting any lexical error) and returns the
    /// borrowed [`Parser`].
    #[expect(
        clippy::must_use_candidate,
        reason = "callers often commit the final token without chaining the returned parser"
    )]
    #[inline]
    pub fn commit(self) -> &'parser mut Parser<'source, 'cache, L, A> {
        self.parser.commit_lookahead();
        self.parser
    }

    /// Emits this token into the open green node without reporting lexical errors (for example
    /// while skipping tokens inside an over-nested construct).
    #[expect(
        clippy::must_use_candidate,
        reason = "callers often skip tokens without chaining the returned parser"
    )]
    #[inline]
    pub fn commit_skipped(self) -> &'parser mut Parser<'source, 'cache, L, A> {
        self.parser.commit_lookahead_skipped();
        self.parser
    }

    /// Wraps this single token inside a new green node of `kind` and returns the borrowed
    /// [`Parser`].
    #[inline]
    pub fn commit_node(mut self, kind: L::Syntax) -> &'parser mut Parser<'source, 'cache, L, A> {
        self.start_node(kind);
        let parser = self.commit();
        parser.finish_node();
        parser
    }
}
