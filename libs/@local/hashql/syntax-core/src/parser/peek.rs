//! Proven lookahead handle borrowing its [`Parser`].

use core::alloc::Allocator;

use rowan::Checkpoint;
use text_size::TextRange;

use super::{Language, LexerToken, Parser};
use crate::lexer::Token as _;

/// Proven lookahead handle carrying `N` buffered tokens while borrowing its [`Parser`].
///
/// Handles returned by [`Parser::peek`] begin with a syntactic token after emitting leading
/// trivia, whereas [`Parser::raw_peek`] may begin with a trivia token without emitting preceding
/// trivia. [`PeekToken::peek_next`] extends a one-token handle to the next syntactic token while
/// holding intervening trivia unemitted until the first token is committed.
///
/// Dropping a handle leaves its tokens buffered for a later peek. Calling [`PeekToken::commit`]
/// emits the first token into the open green node and reports any attached lexical error.
/// Non-trivia commits update [`Parser::last_token_end`].
///
/// Accessors defined for all `N` inspect the first token.
pub struct PeekToken<'parser, 'source, 'cache, L, A: Allocator, const N: usize>
where
    L: Language + ?Sized,
{
    parser: &'parser mut Parser<'source, 'cache, L, A>,
    tokens: [LexerToken<'source, L>; N],
}

impl<'parser, 'source, 'cache, L, A: Allocator, const N: usize>
    PeekToken<'parser, 'source, 'cache, L, A, N>
where
    L: Language + ?Sized,
{
    #[inline]
    pub(super) const fn new(
        parser: &'parser mut Parser<'source, 'cache, L, A>,
        tokens: [LexerToken<'source, L>; N],
    ) -> Self {
        const { assert!(N >= 1, "PeekToken requires at least one token") };

        Self { parser, tokens }
    }

    /// Returns the first buffered token.
    #[inline]
    #[must_use]
    pub const fn token(&self) -> LexerToken<'source, L> {
        const { assert!(N >= 1, "PeekToken requires at least one token") };

        self.tokens[0]
    }

    /// Returns the first buffered token's [`SyntaxKind`](crate::SyntaxKind).
    #[inline]
    #[must_use]
    pub fn kind(&self) -> L::Syntax {
        self.token().kind()
    }

    /// Returns the first buffered token's byte range in the source text.
    #[inline]
    #[must_use]
    pub fn range(&self) -> TextRange {
        self.token().range()
    }

    /// Returns the kinds of all `N` buffered tokens in source order.
    #[inline]
    #[must_use]
    pub fn kinds(&self) -> [L::Syntax; N] {
        self.tokens.map(crate::lexer::Token::kind)
    }

    /// Borrows the underlying language lexer.
    #[inline]
    #[must_use]
    pub const fn lexer(&self) -> &L::Lexer<'source> {
        self.parser.lexer()
    }

    /// Captures a Rowan checkpoint immediately before the first token.
    #[inline]
    #[must_use]
    pub fn checkpoint(&self) -> Checkpoint {
        self.parser.checkpoint()
    }

    /// Opens a new green node immediately before the first token without emitting trivia.
    #[inline]
    pub fn start_node(&mut self, kind: L::Syntax) {
        self.parser.start_node_raw(kind);
    }

    /// Retroactively opens a green node of `kind` at `checkpoint`.
    #[inline]
    pub fn start_node_at(&mut self, checkpoint: Checkpoint, kind: L::Syntax) {
        self.parser.start_node_at(checkpoint, kind);
    }

    /// Closes the open green node immediately before the first token.
    #[inline]
    pub fn finish_node(&mut self) {
        self.parser.finish_node();
    }

    /// Appends a diagnostic error to the parser without consuming any token.
    #[inline]
    pub fn push_error(&mut self, error: L::Error<A>) {
        self.parser.push_error(error);
    }
}

impl<'parser, 'source, 'cache, L, A: Allocator> PeekToken<'parser, 'source, 'cache, L, A, 1>
where
    L: Language + ?Sized,
{
    /// Extends this handle to include the next syntactic token.
    ///
    /// # Errors
    ///
    /// Returns this handle unchanged when the input ends before another syntactic token.
    #[inline]
    pub fn peek_next(self) -> Result<PeekToken<'parser, 'source, 'cache, L, A, 2>, Self> {
        let [first] = self.tokens;

        match self.parser.fill_second_token() {
            Some(second) => Ok(PeekToken::new(self.parser, [first, second])),
            None => Err(PeekToken::new(self.parser, [first])),
        }
    }

    /// Emits this token into the open green node without reporting lexical errors and returns the
    /// borrowed [`Parser`].
    #[inline]
    pub fn commit_skipped(self) -> &'parser mut Parser<'source, 'cache, L, A> {
        let [token] = self.tokens;
        self.parser.clear_lookahead();
        self.parser.emit_token_skipped(token);
        self.parser
    }
}

impl<'parser, 'source, 'cache, L, A> PeekToken<'parser, 'source, 'cache, L, A, 1>
where
    L: Language + ?Sized,
    A: Allocator + Clone,
{
    /// Emits this token into the open green node and returns the borrowed [`Parser`].
    ///
    /// Reports any lexical error attached to the token.
    #[inline]
    pub fn commit(self) -> &'parser mut Parser<'source, 'cache, L, A> {
        let [token] = self.tokens;
        self.parser.clear_lookahead();
        self.parser.emit_token(token);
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
    /// Narrows this handle to its first token while keeping the second token buffered.
    #[inline]
    #[must_use]
    pub const fn into_first(self) -> PeekToken<'parser, 'source, 'cache, L, A, 1> {
        let [first, _] = self.tokens;

        PeekToken::new(self.parser, [first])
    }
}

impl<'parser, 'source, 'cache, L, A> PeekToken<'parser, 'source, 'cache, L, A, 2>
where
    L: Language + ?Sized,
    A: Allocator + Clone,
{
    /// Commits the first token and returns a handle to the second.
    ///
    /// Emits any intervening trivia into the open green node.
    #[inline]
    #[must_use]
    pub fn advance(self) -> PeekToken<'parser, 'source, 'cache, L, A, 1> {
        let [first, second] = self.tokens;
        self.parser.clear_lookahead();
        self.parser.emit_token(first);
        self.parser.flush_tail_trivia();
        self.parser.set_lookahead(second);

        PeekToken::new(self.parser, [second])
    }

    /// Wraps the first token in a green node of `kind` and returns a handle to the second.
    ///
    /// Emits any intervening trivia after closing that node.
    #[inline]
    #[must_use]
    pub fn advance_node(self, kind: L::Syntax) -> PeekToken<'parser, 'source, 'cache, L, A, 1> {
        let [first, second] = self.tokens;
        self.parser.start_node_raw(kind);
        self.parser.clear_lookahead();
        self.parser.emit_token(first);
        self.parser.finish_node();
        self.parser.flush_tail_trivia();
        self.parser.set_lookahead(second);

        PeekToken::new(self.parser, [second])
    }
}
