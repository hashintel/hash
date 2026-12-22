//! Generic recursive-descent Rowan parser core shared across HashQL syntax frontends.

use core::{alloc::Allocator, fmt, mem};

pub use rowan::Checkpoint;
use rowan::{GreenNodeBuilder, NodeCache};
use text_size::{TextRange, TextSize};

use self::lookahead::{LookaheadTail, TriviaGap};
use crate::{
    cst,
    lexer::{Lexer, Token as _},
    syntax_kind::SyntaxKind,
    syntax_kind_set::SyntaxKindSet,
};

mod document;
mod lookahead;
mod peek;
#[cfg(test)]
mod tests;

pub use self::{
    document::{Document, GreenTree, drop_green_iteratively_in},
    peek::PeekToken,
};

/// Limits enforced by a [`Parser`] on the syntax trees it builds.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub struct ParserOptions {
    /// Maximum nesting depth permitted in structured constructs.
    ///
    /// Frontends stop descending and emit a nesting-limit diagnostic past this depth so
    /// downstream recursive passes remain bounded.
    ///
    /// 256 by default.
    pub nesting_limit: u16,
}

impl Default for ParserOptions {
    fn default() -> Self {
        Self { nesting_limit: 256 }
    }
}

/// Reusable green-tree interning cache shared across multiple [`Parser`] calls.
///
/// Hosts parsing many short fragments can construct one `ParseCache` per document and pass it to
/// [`Parser::parse_with_cache_in`] or [`Parser::with_cache_in`] to reuse token and node interning
/// tables across calls.
#[derive(Default)]
pub struct ParseCache {
    cache: NodeCache,
}

impl ParseCache {
    /// Creates an empty interning cache.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }
}

impl fmt::Debug for ParseCache {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.debug_struct("ParseCache").finish_non_exhaustive()
    }
}

/// Token type yielded by `L`'s streaming lexer.
pub type LexerToken<'source, L> = <<L as Language>::Lexer<'source> as Lexer<'source, L>>::Token;

/// Lexical error payload attached to tokens yielded by `L`'s streaming lexer.
pub type LexerError<'source, L> = <LexerToken<'source, L> as crate::lexer::Token<L>>::Error;

/// Frontend language hooks binding a lexer, syntax kinds, errors, and scratch state to [`Parser`].
pub trait Language {
    /// Syntax kind enum for tokens and CST nodes.
    type Syntax: const SyntaxKind;

    /// Streaming lexer over borrowed source text.
    type Lexer<'source>: Lexer<'source, Self>;

    /// Allocator-parameterized diagnostic error produced during parsing.
    type Error<A: Allocator>;

    /// Language-specific scratch state carried on [`Parser`].
    type State: Default;

    /// Constructs a streaming lexer over `source`.
    #[must_use]
    fn lexer(source: &str) -> Self::Lexer<'_>;

    /// Translates a token-level lexical error into diagnostics on `parser`.
    ///
    /// # Implementation Note
    ///
    /// Implementations must only record diagnostics or update [`Language::State`] without
    /// advancing lookahead or mutating the green tree.
    fn record_lex_error<'source, A>(
        parser: &mut Parser<'source, '_, Self, A>,
        token: LexerToken<'source, Self>,
        error: LexerError<'source, Self>,
    ) where
        A: Allocator + Clone;
}

/// Entry-point grammar parsed inside a root node by [`Parser::parse_in`].
pub trait Grammar<L>
where
    L: Language + ?Sized,
{
    /// Root CST marker selecting the item returned by [`Document::tree`].
    type Root: cst::TreeRoot<L>;

    /// Parses the document body inside the opened [`SyntaxKind::ROOT`] node.
    ///
    /// # Implementation Note
    ///
    /// Implementations must consume every token through EOF, including trailing trivia. The
    /// finished [`Document`] then covers the entire source text losslessly.
    fn parse<A>(parser: &mut Parser<'_, '_, L, A>)
    where
        A: Allocator + Clone;
}

/// Streaming recursive-descent LL(2) parser building a lossless Rowan green tree.
pub struct Parser<'source, 'cache, L, A: Allocator>
where
    L: Language + ?Sized,
{
    lexer: L::Lexer<'source>,
    lookahead: Option<LexerToken<'source, L>>,
    tail: LookaheadTail<LexerToken<'source, L>>,
    builder: GreenNodeBuilder<'cache>,
    errors: Vec<L::Error<A>, A>,
    last_token_end: TextSize,
    depth: u32,
    max_depth: u32,
    nesting_exceeded: bool,
    options: ParserOptions,
    state: L::State,
    open_depth: u32,
    max_open_depth: u32,
}

impl<'source, L, A: Allocator> Parser<'source, 'static, L, A>
where
    L: Language + ?Sized,
{
    /// Creates a parser with a fresh green-node builder.
    #[must_use]
    pub fn new_in(source: &'source str, options: ParserOptions, alloc: A) -> Self {
        Self::with_builder_in(source, GreenNodeBuilder::new(), options, alloc)
    }

    /// Parses `source` under grammar `G` into a lossless [`Document`].
    #[must_use]
    pub fn parse_in<G>(
        source: &'source str,
        options: ParserOptions,
        alloc: A,
    ) -> Document<L, G::Root, A>
    where
        G: Grammar<L>,
        A: Clone,
    {
        Self::parse_with_builder_in::<G>(source, GreenNodeBuilder::new(), options, alloc)
    }
}

impl<'source, 'cache, L, A: Allocator> Parser<'source, 'cache, L, A>
where
    L: Language + ?Sized,
{
    /// Creates a parser reusing `cache` for green token and node interning.
    #[must_use]
    pub fn with_cache_in(
        source: &'source str,
        cache: &'cache mut ParseCache,
        options: ParserOptions,
        alloc: A,
    ) -> Self {
        Self::with_builder_in(
            source,
            GreenNodeBuilder::with_cache(&mut cache.cache),
            options,
            alloc,
        )
    }

    /// Parses `source` under grammar `G` into a lossless [`Document`], reusing `cache` for green
    /// token and node interning.
    #[must_use]
    pub fn parse_with_cache_in<G>(
        source: &'source str,
        cache: &'cache mut ParseCache,
        options: ParserOptions,
        alloc: A,
    ) -> Document<L, G::Root, A>
    where
        G: Grammar<L>,
        A: Clone,
    {
        Self::parse_with_builder_in::<G>(
            source,
            GreenNodeBuilder::with_cache(&mut cache.cache),
            options,
            alloc,
        )
    }

    fn with_builder_in(
        source: &'source str,
        builder: GreenNodeBuilder<'cache>,
        options: ParserOptions,
        alloc: A,
    ) -> Self {
        Self {
            lexer: L::lexer(source),
            lookahead: None,
            tail: LookaheadTail::Empty,
            builder,
            errors: Vec::new_in(alloc),
            last_token_end: TextSize::new(0),
            depth: 0,
            max_depth: 0,
            nesting_exceeded: false,
            options,
            state: L::State::default(),
            open_depth: 0,
            max_open_depth: 0,
        }
    }

    fn parse_with_builder_in<G>(
        source: &'source str,
        builder: GreenNodeBuilder<'cache>,
        options: ParserOptions,
        alloc: A,
    ) -> Document<L, G::Root, A>
    where
        G: Grammar<L>,
        A: Clone,
    {
        let mut parser = Self::with_builder_in(source, builder, options, alloc);
        parser.start_node_raw(L::Syntax::ROOT);
        G::parse(&mut parser);
        parser.finish_node();
        parser.finish()
    }

    /// Finishes the green tree and packages it into a [`Document`] with root marker `R`.
    ///
    /// Iterative dropping is enabled when either [`Parser::max_depth`] or the peak open-node depth
    /// exceeds the iterative-drop threshold.
    ///
    /// # Panics
    ///
    /// Panics in debug builds if the finished tree does not cover the full source length or if
    /// open green nodes remain unclosed.
    #[must_use]
    pub fn finish<R>(self) -> Document<L, R, A>
    where
        R: cst::TreeRoot<L>,
    {
        let eof = self.eof_offset();
        let tree = self.builder.finish();
        debug_assert_eq!(
            tree.text_len(),
            eof,
            "finished document must cover the full source text"
        );
        debug_assert_eq!(self.open_depth, 0);

        let deep = self.max_depth.max(self.max_open_depth) > document::ITERATIVE_DROP_THRESHOLD;
        Document::new(tree, self.errors, deep)
    }

    /// Returns the allocator backing parser diagnostics and scratch vectors.
    #[inline]
    #[must_use]
    pub fn allocator(&self) -> &A {
        self.errors.allocator()
    }

    /// Borrows the underlying streaming lexer.
    #[inline]
    #[must_use]
    pub const fn lexer(&self) -> &L::Lexer<'source> {
        &self.lexer
    }

    /// Returns the source slice covered by `range`.
    #[inline]
    #[must_use]
    pub fn slice(&self, range: TextRange) -> &'source str {
        self.lexer.slice(range)
    }

    /// Returns the byte offset of the end of input.
    #[inline]
    #[must_use]
    pub fn eof_offset(&self) -> TextSize {
        self.lexer.eof_offset()
    }

    /// Returns the byte range covering the entire source string.
    #[inline]
    #[must_use]
    pub fn source_range(&self) -> TextRange {
        TextRange::up_to(self.eof_offset())
    }

    /// Returns the exclusive end offset of the last committed syntactic token.
    #[inline]
    #[must_use]
    pub const fn last_token_end(&self) -> TextSize {
        self.last_token_end
    }

    /// Returns the configured [`ParserOptions`].
    #[inline]
    #[must_use]
    pub const fn options(&self) -> ParserOptions {
        self.options
    }

    /// Borrows the language-specific scratch state.
    #[inline]
    #[must_use]
    pub const fn state(&self) -> &L::State {
        &self.state
    }

    /// Mutably borrows the language-specific scratch state.
    #[inline]
    pub const fn state_mut(&mut self) -> &mut L::State {
        &mut self.state
    }

    /// Returns all collected errors so far.
    #[inline]
    #[must_use]
    pub const fn errors(&self) -> &[L::Error<A>] {
        self.errors.as_slice()
    }

    /// Mutably borrows the collected errors.
    #[inline]
    pub const fn errors_mut(&mut self) -> &mut [L::Error<A>] {
        &mut self.errors
    }

    /// Appends a diagnostic error to the parser.
    #[inline]
    pub fn push_error(&mut self, error: L::Error<A>) {
        self.errors.push(error);
    }

    /// Returns the current nesting depth.
    #[inline]
    #[must_use]
    pub const fn depth(&self) -> u32 {
        self.depth
    }

    /// Returns the maximum nesting depth observed so far.
    #[inline]
    #[must_use]
    pub const fn max_depth(&self) -> u32 {
        self.max_depth
    }

    /// Raises [`Parser::max_depth`] to at least `depth`, returning `true` if it increased.
    #[inline]
    pub const fn record_depth(&mut self, depth: u32) -> bool {
        if depth > self.max_depth {
            self.max_depth = depth;
            true
        } else {
            false
        }
    }

    /// Returns [`ParserOptions::nesting_limit`] widened to `u32`.
    #[inline]
    #[must_use]
    pub const fn nesting_limit(&self) -> u32 {
        self.options.nesting_limit as u32
    }

    /// Reports whether the parser has recorded a nesting-limit violation.
    #[inline]
    #[must_use]
    pub const fn nesting_exceeded(&self) -> bool {
        self.nesting_exceeded
    }

    /// Marks the parser as having exceeded its nesting limit, returning `true` only on the first
    /// transition.
    #[inline]
    pub const fn mark_nesting_exceeded(&mut self) -> bool {
        let first = !self.nesting_exceeded;
        self.nesting_exceeded = true;
        first
    }

    /// Runs `parse` one nesting level deeper, updating [`Parser::max_depth`] and restoring
    /// [`Parser::depth`] afterward.
    #[inline]
    pub fn with_depth<R>(&mut self, parse: impl FnOnce(&mut Self) -> R) -> R {
        self.depth += 1;
        if self.depth > self.max_depth {
            self.max_depth = self.depth;
        }

        let result = parse(self);
        self.depth -= 1;
        result
    }

    /// Captures a Rowan checkpoint at the current builder position.
    #[inline]
    #[must_use]
    pub fn checkpoint(&self) -> Checkpoint {
        self.builder.checkpoint()
    }

    /// Opens a green node without emitting leading trivia.
    #[inline]
    pub fn start_node_raw(&mut self, kind: L::Syntax) {
        self.builder.start_node(kind.into_raw());
        self.open_depth += 1;
        self.max_open_depth = self.max_open_depth.max(self.open_depth);
    }

    /// Retroactively opens a green node of `kind` at `checkpoint`.
    ///
    /// Retroactive wrapping can deepen the finished green tree beyond the peak open-node depth.
    /// Iterative loops that wrap the same checkpoint repeatedly must report the resulting chain
    /// depth through [`Parser::record_depth`] so [`Document`] enables iterative dropping for deep
    /// trees.
    #[inline]
    pub fn start_node_at(&mut self, checkpoint: Checkpoint, kind: L::Syntax) {
        self.builder.start_node_at(checkpoint, kind.into_raw());
        self.open_depth += 1;
        self.max_open_depth = self.max_open_depth.max(self.open_depth);
    }

    /// Closes the open green node before emitting any trailing trivia.
    #[inline]
    pub fn finish_node(&mut self) {
        self.builder.finish_node();
        debug_assert!(self.open_depth > 0);
        self.open_depth -= 1;
    }

    /// Peeks the next token, including trivia.
    #[inline]
    pub fn raw_peek(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        let token = match self.lookahead {
            Some(token) => token,
            None => self.refill_raw_lookahead()?,
        };

        Some(PeekToken::new(self, [token]))
    }

    /// Peeks the next token only when it is non-trivia and directly adjacent to
    /// [`Parser::last_token_end`].
    #[inline]
    pub fn peek_adjacent(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        let last_end = self.last_token_end;
        let token = self.raw_peek()?;

        (!token.kind().is_trivia() && token.range().start() == last_end).then_some(token)
    }

    #[inline]
    pub(super) const fn clear_lookahead(&mut self) {
        self.lookahead = None;
    }

    #[inline]
    pub(super) const fn set_lookahead(&mut self, token: LexerToken<'source, L>) {
        self.lookahead = Some(token);
    }

    #[inline]
    pub(super) fn emit_token_skipped(&mut self, token: LexerToken<'source, L>) {
        self.builder
            .token(token.kind().into_raw(), self.lexer.slice(token.range()));

        if !token.kind().is_trivia() {
            self.last_token_end = token.range().end();
        }
    }

    #[inline]
    pub(super) fn fill_second_token(&mut self) -> Option<LexerToken<'source, L>> {
        self.tail.fill_second::<L>(&mut self.lexer)
    }

    #[inline(never)]
    fn refill_raw_lookahead(&mut self) -> Option<LexerToken<'source, L>> {
        let token = if self.tail.is_empty() {
            self.lexer.next_token()?
        } else {
            self.tail.pop_raw_front::<L>(&self.lexer)?
        };

        self.lookahead = Some(token);
        Some(token)
    }
}

impl<'source, 'cache, L, A> Parser<'source, 'cache, L, A>
where
    L: Language + ?Sized,
    A: Allocator + Clone,
{
    #[inline]
    pub(super) fn emit_token(&mut self, token: LexerToken<'source, L>) {
        self.builder
            .token(token.kind().into_raw(), self.lexer.slice(token.range()));

        if !token.kind().is_trivia() {
            self.last_token_end = token.range().end();
        }

        if let Some(error) = token.error() {
            L::record_lex_error(self, token, error);
        }
    }

    #[inline]
    fn emit_trivia(&mut self, trivia: LexerToken<'source, L>) {
        self.builder
            .token(trivia.kind().into_raw(), self.lexer.slice(trivia.range()));

        if let Some(error) = trivia.error() {
            L::record_lex_error(self, trivia, error);
        }
    }

    #[cold]
    #[inline(never)]
    fn emit_spilled_trivia(&mut self, range: TextRange) {
        if range.is_empty() {
            return;
        }

        let mut replay = self.lexer.fork_at(range.start());
        while let Some(trivia) = replay.next_token() {
            self.emit_trivia(trivia);
            if trivia.range().end() >= range.end() {
                break;
            }
        }
    }

    #[inline]
    fn emit_trivia_gap(&mut self, gap: TriviaGap<LexerToken<'source, L>>) {
        match gap {
            TriviaGap::Inline(tokens) => {
                for trivia in tokens {
                    self.emit_trivia(trivia);
                }
            }
            TriviaGap::Spill(range) => {
                self.emit_spilled_trivia(range);
            }
        }
    }

    #[inline]
    pub(super) fn flush_tail_trivia(&mut self) {
        match mem::replace(&mut self.tail, LookaheadTail::Empty) {
            LookaheadTail::Empty => {}
            LookaheadTail::Ahead { gap, .. } | LookaheadTail::EofTrivia(gap) => {
                self.emit_trivia_gap(gap);
            }
        }
    }

    #[cold]
    #[inline(never)]
    fn refill_from_tail(&mut self) -> Option<LexerToken<'source, L>> {
        match mem::replace(&mut self.tail, LookaheadTail::Empty) {
            LookaheadTail::Empty => None,
            LookaheadTail::Ahead { gap, second } => {
                self.emit_trivia_gap(gap);
                self.lookahead = Some(second);
                Some(second)
            }
            LookaheadTail::EofTrivia(gap) => {
                self.emit_trivia_gap(gap);
                None
            }
        }
    }

    #[inline(never)]
    fn refill_lookahead(&mut self) -> Option<LexerToken<'source, L>> {
        if let Some(token) = self.lookahead {
            if !token.kind().is_trivia() {
                return Some(token);
            }

            self.lookahead = None;
            self.emit_trivia(token);
        }

        if !self.tail.is_empty() {
            return self.refill_from_tail();
        }

        while let Some(token) = self.lexer.next_token() {
            if !token.kind().is_trivia() {
                self.lookahead = Some(token);
                return Some(token);
            }

            self.emit_trivia(token);
        }

        None
    }

    /// Emits any leading trivia into the open node and borrows the next non-trivia token.
    #[inline]
    pub fn peek(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        let token = match self.lookahead {
            Some(token) if !token.kind().is_trivia() => token,
            _ => self.refill_lookahead()?,
        };

        Some(PeekToken::new(self, [token]))
    }

    /// Returns the kind of the next non-trivia token without consuming it.
    #[inline]
    pub fn peek_kind(&mut self) -> Option<L::Syntax> {
        self.peek().map(|token| token.kind())
    }

    /// Emits any leading trivia into the open node.
    #[inline]
    pub fn flush_trivia(&mut self) {
        if let Some(token) = self.lookahead
            && !token.kind().is_trivia()
        {
            return;
        }

        let _: Option<LexerToken<'source, L>> = self.refill_lookahead();
    }

    /// Emits leading trivia into the enclosing node before opening a child node of `kind`.
    #[inline]
    pub fn start_node(&mut self, kind: L::Syntax) {
        self.flush_trivia();
        self.start_node_raw(kind);
    }

    /// Reports whether the next non-trivia token's kind belongs to `set`.
    #[inline]
    pub fn at_set(&mut self, set: SyntaxKindSet<L::Syntax>) -> bool {
        self.peek().is_some_and(|token| set.contains(token.kind()))
    }

    /// Consumes the next non-trivia token if its kind equals `expected`, returning its range.
    #[inline]
    pub fn try_bump(&mut self, expected: L::Syntax) -> Option<TextRange> {
        let token = self.peek()?;
        if token.kind() != expected {
            return None;
        }

        let range = token.range();
        token.commit();
        Some(range)
    }

    /// Wraps the next non-trivia token in a [`SyntaxKind::ERROR`] node, if present.
    #[inline]
    pub fn error_node(&mut self) {
        if let Some(token) = self.peek() {
            token.commit_node(L::Syntax::ERROR);
        }
    }

    /// Consumes every leading [`SyntaxKind::INVALID_TOKEN`] into its own [`SyntaxKind::ERROR`]
    /// node and reports whether it skipped at least one.
    pub fn skip_invalid_tokens(&mut self) -> bool {
        let mut skipped = false;
        while let Some(token) = self.peek()
            && token.kind() == L::Syntax::INVALID_TOKEN
        {
            token.commit_node(L::Syntax::ERROR);
            skipped = true;
        }

        skipped
    }
}
