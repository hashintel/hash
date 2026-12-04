//! Proven lookahead handle borrowing its [`Parser`].

use core::alloc::Allocator;

use rowan::Checkpoint;
use text_size::TextRange;

use super::{Language, LexerToken, Parser};
use crate::lexer::Token as _;

/// Proven lookahead over the next `N` tokens, borrowing its [`Parser`].
///
/// Holding a `PeekToken` guarantees `N` buffered tokens. Handles returned by [`Parser::peek`] hold
/// a syntactic token after flushing leading trivia, whereas [`Parser::raw_peek`] may borrow a
/// trivia token without flushing. [`PeekToken::peek_next`] extends a one-token handle to the
/// syntactic token after it, and the trivia between the two stays buffered until the first
/// token is committed.
///
/// Dropping a handle leaves its tokens buffered for a later peek. Calling [`PeekToken::commit`]
/// clears the lookahead slot and emits the token into the green tree, reporting any attached
/// lexical error. Non-trivia commits advance [`Parser::last_token_end`].
///
/// Every accessor shared by all `N` describes the first token.
pub struct PeekToken<'parser, 'source, 'cache, L, A: Allocator, const N: usize>
where
    L: Language + ?Sized,
{
    parser: &'parser mut Parser<'source, 'cache, L, A>,
}

impl<'parser, 'source, 'cache, L, A: Allocator, const N: usize>
    PeekToken<'parser, 'source, 'cache, L, A, N>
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

    /// Closes the currently open green node immediately before this token.
    #[inline]
    pub fn finish_node(&mut self) {
        self.parser.finish_node();
    }

    /// Appends a diagnostic error to the parser without consuming this token.
    #[inline]
    pub fn push_error(&mut self, error: L::Error<A>) {
        self.parser.push_error(error);
    }
}

impl<'parser, 'source, 'cache, L, A: Allocator> PeekToken<'parser, 'source, 'cache, L, A, 1>
where
    L: Language + ?Sized,
{
    /// Extends this handle to the syntactic token after this one.
    ///
    /// # Errors
    ///
    /// Returns this handle unchanged when the input ends before another syntactic token.
    #[inline]
    pub fn peek_next(self) -> Result<PeekToken<'parser, 'source, 'cache, L, A, 2>, Self> {
        if self.parser.fill_queue() {
            Ok(PeekToken::new(self.parser))
        } else {
            Err(self)
        }
    }
}

impl<'parser, 'source, 'cache, L, A> PeekToken<'parser, 'source, 'cache, L, A, 1>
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

impl<'parser, 'source, 'cache, L, A: Allocator> PeekToken<'parser, 'source, 'cache, L, A, 2>
where
    L: Language + ?Sized,
{
    /// Returns the kinds of both buffered tokens in source order.
    #[inline]
    #[must_use]
    pub fn kinds(&self) -> [L::Syntax; 2] {
        [self.kind(), self.parser.queued_kind()]
    }

    /// Narrows this handle to its first token, leaving the second buffered.
    #[inline]
    #[must_use]
    pub const fn into_first(self) -> PeekToken<'parser, 'source, 'cache, L, A, 1> {
        PeekToken::new(self.parser)
    }
}

impl<'parser, 'source, 'cache, L, A> PeekToken<'parser, 'source, 'cache, L, A, 2>
where
    L: Language + ?Sized,
    A: Allocator + Clone,
{
    /// Commits the first token and returns the handle of the second.
    ///
    /// The trivia between the two tokens is emitted into the open green node.
    #[inline]
    #[must_use]
    pub fn advance(self) -> PeekToken<'parser, 'source, 'cache, L, A, 1> {
        self.parser.commit_lookahead();
        self.parser.load_queued();

        PeekToken::new(self.parser)
    }

    /// Wraps the first token inside a new green node of `kind` and returns the handle of the
    /// second.
    ///
    /// The trivia between the two tokens is emitted after the new node closes.
    #[inline]
    #[must_use]
    pub fn advance_node(mut self, kind: L::Syntax) -> PeekToken<'parser, 'source, 'cache, L, A, 1> {
        self.start_node(kind);
        self.parser.commit_lookahead();
        self.parser.finish_node();
        self.parser.load_queued();

        PeekToken::new(self.parser)
    }
}
