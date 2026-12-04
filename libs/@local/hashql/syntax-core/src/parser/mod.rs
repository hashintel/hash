//! Generic recursive-descent Rowan parser core shared across HashQL syntax frontends.

use alloc::collections::VecDeque;
use core::{alloc::Allocator, mem};

pub use rowan::Checkpoint;
use rowan::{GreenNodeBuilder, NodeCache};
use text_size::{TextRange, TextSize};

use crate::{
    cst,
    lexer::{Lexer, Token as _},
    syntax_kind::SyntaxKind,
    syntax_kind_set::SyntaxKindSet,
};

mod document;
mod peek;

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
    /// downstream recursive passes stay bounded.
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
/// Hosts that parse many short fragments can construct one `ParseCache` per document and pass it
/// to [`Parser::parse_with_cache_in`] or [`Parser::with_cache_in`] to reuse token and node
/// interning tables across calls.
#[derive(Debug, Default)]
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
    /// Implementations record diagnostics or update [`Language::State`] without advancing
    /// lookahead or mutating the green tree.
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

    /// Parses the document body inside the already-opened [`SyntaxKind::ROOT`] node.
    ///
    /// Implementations must consume every token through EOF, including trailing trivia. The
    /// finished [`Document`] then covers the entire source text losslessly.
    fn parse<A>(parser: &mut Parser<'_, '_, L, A>)
    where
        A: Allocator + Clone;
}

#[derive(Debug, Copy, Clone)]
enum Lookahead<T> {
    Empty,
    Token(T),
    Eof,
}

/// Streaming recursive-descent LL(2) parser building a lossless Rowan green tree.
pub struct Parser<'source, 'cache, L, A: Allocator>
where
    L: Language + ?Sized,
{
    lexer: L::Lexer<'source>,
    lookahead: Lookahead<LexerToken<'source, L>>,
    queue: VecDeque<LexerToken<'source, L>, A>,
    exhausted: bool,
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
    pub fn new_in(source: &'source str, options: ParserOptions, alloc: A) -> Self
    where
        A: Clone,
    {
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
    ) -> Self
    where
        A: Clone,
    {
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
    ) -> Self
    where
        A: Clone,
    {
        Self {
            lexer: L::lexer(source),
            lookahead: Lookahead::Empty,
            queue: VecDeque::new_in(alloc.clone()),
            exhausted: false,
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
    /// Callers must close the opened [`SyntaxKind::ROOT`] node and consume every token through EOF
    /// before calling this method. Iterative dropping is enabled when either [`Parser::max_depth`]
    /// or the peak open-node depth exceeds the iterative-drop threshold.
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

    /// Mutably borrows the collected errors (for example to coalesce or annotate an earlier
    /// diagnostic).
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

    /// Raises [`Parser::max_depth`] to at least `depth`.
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

    /// Reports whether the parser has already recorded a nesting-limit violation.
    #[inline]
    #[must_use]
    pub const fn nesting_exceeded(&self) -> bool {
        self.nesting_exceeded
    }

    /// Marks the parser as having exceeded its nesting limit, returning `true` only on the first
    /// transition so callers emit one nesting-limit diagnostic per document.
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

    /// Opens a green node without flushing leading trivia.
    ///
    /// Use this for [`SyntaxKind::ROOT`] (so leading document trivia stays inside the root) or
    /// when the grammar inspects trivia directly.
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

    /// Closes the currently open green node before flushing any trailing trivia.
    #[inline]
    pub fn finish_node(&mut self) {
        self.builder.finish_node();
        debug_assert!(self.open_depth > 0);
        self.open_depth -= 1;
    }

    #[inline]
    pub(super) fn peeked_token(&self) -> LexerToken<'source, L> {
        match self.lookahead {
            Lookahead::Token(token) => token,
            Lookahead::Empty | Lookahead::Eof => {
                unreachable!("PeekToken guarantees a buffered token")
            }
        }
    }

    /// Returns the kind of the syntactic token buffered behind the lookahead slot.
    #[inline]
    pub(super) fn queued_kind(&self) -> L::Syntax {
        let Some(token) = self.queue.back() else {
            unreachable!("a two-token PeekToken guarantees a queued token")
        };

        token.kind()
    }

    /// Lexes past the lookahead slot up to the next syntactic token and reports whether the
    /// input holds one.
    #[inline(never)]
    pub(super) fn fill_queue(&mut self) -> bool {
        if let Some(last) = self.queue.back()
            && !last.kind().is_trivia()
        {
            return true;
        }

        while !self.exhausted {
            let Some(token) = self.lexer.next_token() else {
                self.exhausted = true;
                break;
            };

            self.queue.push_back(token);
            if !token.kind().is_trivia() {
                return true;
            }
        }

        false
    }

    #[inline]
    pub(super) fn commit_lookahead_skipped(&mut self) {
        let Lookahead::Token(token) = mem::replace(&mut self.lookahead, Lookahead::Empty) else {
            unreachable!("PeekToken guarantees a buffered token")
        };

        self.builder
            .token(token.kind().into_raw(), self.lexer.slice(token.range()));

        if !token.kind().is_trivia() {
            self.last_token_end = token.range().end();
        }
    }
}

impl<'source, 'cache, L, A> Parser<'source, 'cache, L, A>
where
    L: Language + ?Sized,
    A: Allocator + Clone,
{
    #[inline]
    pub(super) fn commit_lookahead(&mut self) {
        let Lookahead::Token(token) = mem::replace(&mut self.lookahead, Lookahead::Empty) else {
            unreachable!("PeekToken guarantees a buffered token")
        };

        self.builder
            .token(token.kind().into_raw(), self.lexer.slice(token.range()));

        if !token.kind().is_trivia() {
            self.last_token_end = token.range().end();
        }

        if let Some(error) = token.error() {
            L::record_lex_error(self, token, error);
        }
    }

    /// Emits the queued trivia into the open node and moves the queued syntactic token into the
    /// empty lookahead slot.
    #[inline]
    pub(super) fn load_queued(&mut self) {
        let loaded = self.refill_lookahead();
        debug_assert!(
            loaded.is_some(),
            "a two-token PeekToken guarantees a queued token"
        );
    }

    #[inline(never)]
    fn refill_raw_lookahead(&mut self) -> bool {
        let next = match self.queue.pop_front() {
            Some(token) => Some(token),
            None if self.exhausted => None,
            None => self.lexer.next_token(),
        };

        if let Some(token) = next {
            self.lookahead = Lookahead::Token(token);
            true
        } else {
            self.exhausted = true;
            self.lookahead = Lookahead::Eof;
            false
        }
    }

    #[inline(never)]
    fn refill_lookahead(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        loop {
            match self.lookahead {
                Lookahead::Token(token) if !token.kind().is_trivia() => {
                    return Some(PeekToken::new(self));
                }
                Lookahead::Token(trivia) => {
                    self.lookahead = Lookahead::Empty;
                    self.builder
                        .token(trivia.kind().into_raw(), self.lexer.slice(trivia.range()));
                    if let Some(error) = trivia.error() {
                        L::record_lex_error(self, trivia, error);
                    }
                }
                Lookahead::Eof => return None,
                Lookahead::Empty => {
                    if !self.refill_raw_lookahead() {
                        return None;
                    }
                }
            }
        }
    }

    /// Peeks the next token, including trivia.
    #[inline]
    pub fn raw_peek(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        match self.lookahead {
            Lookahead::Token(_) => Some(PeekToken::new(self)),
            Lookahead::Eof => None,
            Lookahead::Empty => self.refill_raw_lookahead().then(|| PeekToken::new(self)),
        }
    }

    /// Emits any leading trivia into the open node and borrows the next non-trivia token.
    #[inline]
    pub fn peek(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        if let Lookahead::Token(token) = self.lookahead
            && !token.kind().is_trivia()
        {
            return Some(PeekToken::new(self));
        }

        self.refill_lookahead()
    }

    /// Peeks the next token only when it is non-trivia and directly adjacent to
    /// [`Parser::last_token_end`].
    #[inline]
    pub fn peek_adjacent(&mut self) -> Option<PeekToken<'_, 'source, 'cache, L, A, 1>> {
        let last_end = self.last_token_end;
        let token = self.raw_peek()?;

        (!token.kind().is_trivia() && token.range().start() == last_end).then_some(token)
    }

    /// Returns the kind of the next non-trivia token without consuming it.
    #[inline]
    pub fn peek_kind(&mut self) -> Option<L::Syntax> {
        self.peek().map(|token| token.kind())
    }

    /// Emits any leading trivia into the currently open node.
    #[inline]
    pub fn flush_trivia(&mut self) {
        let _: Option<PeekToken<'_, 'source, 'cache, L, A, 1>> = self.peek();
    }

    /// Flushes leading trivia into the enclosing node before opening a child node of `kind`.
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

    /// Wraps the next non-trivia token (if any) in a [`SyntaxKind::ERROR`] node.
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

#[cfg(test)]
mod tests {
    use alloc::alloc::Global;
    use core::{
        alloc::Allocator,
        fmt::{self, Display},
    };
    use std::thread;

    use text_size::{TextRange, TextSize};

    use super::{Grammar, Language, LexerError, LexerToken, ParseCache, Parser, ParserOptions};
    use crate::{
        cst::{self, Node as _},
        lexer::{Lexer, Token, assert_source_len},
        stack::ensure_sufficient_stack,
        syntax_kind::SyntaxKind,
    };

    #[derive(Debug, Copy, Clone, hashql_core::id::Id)]
    #[id(const, display = !)]
    #[repr(u8)]
    enum MiniKind {
        LParen,
        RParen,
        Atom,
        Whitespace,
        Invalid,
        Root,
        Group,
        Error,
    }

    const impl SyntaxKind for MiniKind {
        type SetStorage = u64;

        const ERROR: Self = Self::Error;
        const INVALID_TOKEN: Self = Self::Invalid;
        const ROOT: Self = Self::Root;

        fn is_trivia(self) -> bool {
            matches!(self, Self::Whitespace)
        }
    }

    impl Display for MiniKind {
        fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
            fmt.write_str(match self {
                Self::LParen => "`(`",
                Self::RParen => "`)`",
                Self::Atom => "atom",
                Self::Whitespace => "whitespace",
                Self::Invalid => "invalid",
                Self::Root => "root",
                Self::Group => "group",
                Self::Error => "error",
            })
        }
    }

    #[derive(Debug, Copy, Clone)]
    struct MiniToken {
        kind: MiniKind,
        range: TextRange,
        error: Option<&'static str>,
    }

    impl Token<MiniLang> for MiniToken {
        type Error = &'static str;

        fn kind(self) -> MiniKind {
            self.kind
        }

        fn range(self) -> TextRange {
            self.range
        }

        fn error(self) -> Option<&'static str> {
            self.error
        }
    }

    struct MiniLexer<'source> {
        source: &'source str,
        eof: TextSize,
        offset: usize,
    }

    impl<'source> Lexer<'source, MiniLang> for MiniLexer<'source> {
        type Token = MiniToken;

        fn source(&self) -> &'source str {
            self.source
        }

        fn eof_offset(&self) -> TextSize {
            self.eof
        }

        #[expect(
            clippy::cast_possible_truncation,
            reason = "assert_source_len ensures offsets fit in u32"
        )]
        fn next_token(&mut self) -> Option<MiniToken> {
            let byte = *self.source.as_bytes().get(self.offset)?;
            let start = self.offset;
            self.offset += 1;
            let range = TextRange::new(
                TextSize::new(start as u32),
                TextSize::new(self.offset as u32),
            );
            let (kind, error) = match byte {
                b'(' => (MiniKind::LParen, None),
                b')' => (MiniKind::RParen, None),
                b' ' => (MiniKind::Whitespace, None),
                b'a'..=b'z' => (MiniKind::Atom, None),
                _ => (MiniKind::Invalid, Some("bad byte")),
            };
            Some(MiniToken { kind, range, error })
        }
    }

    struct MiniLang(!);

    impl Language for MiniLang {
        type Error<A: Allocator> = (TextRange, &'static str);
        type Lexer<'source> = MiniLexer<'source>;
        type State = ();
        type Syntax = MiniKind;

        fn lexer(source: &str) -> MiniLexer<'_> {
            MiniLexer {
                source,
                eof: assert_source_len(source),
                offset: 0,
            }
        }

        fn record_lex_error<'source, A>(
            parser: &mut Parser<'source, '_, Self, A>,
            token: LexerToken<'source, Self>,
            error: LexerError<'source, Self>,
        ) where
            A: Allocator + Clone,
        {
            parser.push_error((token.range(), error));
        }
    }

    struct GroupKind(!);

    impl cst::NodeKind<MiniLang> for GroupKind {
        const KIND: MiniKind = MiniKind::Group;
        const NAME: &'static str = "Group";
    }

    struct MiniRoot(!);

    impl cst::TreeRoot<MiniLang> for MiniRoot {
        type Item<'tree> = cst::SyntaxNode<'tree, MiniLang, GroupKind>;

        fn extract(root: cst::SyntaxNodeData<'_, MiniLang>) -> Option<Self::Item<'_>> {
            root.child_node()
        }
    }

    struct MiniGrammar;

    fn parse_group<A>(parser: &mut Parser<'_, '_, MiniLang, A>)
    where
        A: Allocator + Clone,
    {
        parser.with_depth(|parser| {
            ensure_sufficient_stack(|| {
                let Some(mut open) = parser.peek() else {
                    return;
                };
                if open.kind() != MiniKind::LParen {
                    open.commit_node(MiniKind::Error);
                    return;
                }
                open.start_node(MiniKind::Group);
                let parser = open.commit();
                while let Some(token) = parser.peek() {
                    match token.kind() {
                        MiniKind::LParen => parse_group(parser),
                        MiniKind::RParen => {
                            token.commit();
                            break;
                        }
                        MiniKind::Atom
                        | MiniKind::Whitespace
                        | MiniKind::Invalid
                        | MiniKind::Root
                        | MiniKind::Group
                        | MiniKind::Error => {
                            token.commit();
                        }
                    }
                }
                parser.finish_node();
            });
        });
    }

    impl Grammar<MiniLang> for MiniGrammar {
        type Root = MiniRoot;

        fn parse<A>(parser: &mut Parser<'_, '_, MiniLang, A>)
        where
            A: Allocator + Clone,
        {
            parse_group(parser);

            while let Some(token) = parser.peek() {
                token.commit_node(MiniKind::Error);
            }
        }
    }

    #[test]
    fn peek_drop_adjacent_and_cache() {
        let mut cache = ParseCache::new();
        let doc = Parser::<MiniLang, _>::parse_with_cache_in::<MiniGrammar>(
            " (a b) ",
            &mut cache,
            ParserOptions::default(),
            Global,
        );
        assert!(doc.is_valid());
        assert_eq!(doc.green().to_string(), " (a b) ");
        let group = doc.tree().item().expect("root should contain a group");
        assert_eq!(group.text_range(), TextRange::new(1.into(), 6.into()));

        let mut parser = Parser::<MiniLang, _>::new_in("ab c", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);
        let first = parser.peek().expect("first atom");
        assert_eq!(first.range(), TextRange::new(0.into(), 1.into()));
        first.commit();
        let second = parser.peek_adjacent().expect("adjacent atom");
        assert_eq!(second.range(), TextRange::new(1.into(), 2.into()));
        second.commit();
        assert!(parser.peek_adjacent().is_none());
        parser.flush_trivia();
        let third = parser.peek().expect("third atom");
        assert_eq!(third.range(), TextRange::new(3.into(), 4.into()));
        third.commit();
        parser.finish_node();
        let doc = parser.finish::<MiniRoot>();
        assert_eq!(doc.green().to_string(), "ab c");
    }

    #[test]
    fn deep_document_and_green_tree_drop_on_small_stack() {
        let depth = 4_000_usize;
        let mut source = String::with_capacity(depth * 2);
        for _ in 0..depth {
            source.push('(');
        }
        for _ in 0..depth {
            source.push(')');
        }

        let handle = thread::Builder::new()
            .stack_size(128 * 1024)
            .spawn(move || {
                let doc = Parser::<MiniLang, _>::parse_in::<MiniGrammar>(
                    &source,
                    ParserOptions::default(),
                    Global,
                );
                assert!(doc.is_valid());
                assert_eq!(usize::from(doc.green().text_len()), depth * 2);
                drop(doc);

                let doc = Parser::<MiniLang, _>::parse_in::<MiniGrammar>(
                    &source,
                    ParserOptions::default(),
                    Global,
                );
                let tree = doc.into_tree();
                assert_eq!(usize::from(tree.green().text_len()), depth * 2);
                drop(tree);
            })
            .expect("thread spawn should succeed");
        handle.join().expect("deep drop should not overflow stack");
    }

    #[test]
    fn deep_open_nodes_drop_on_small_stack() {
        struct UnannotatedGrammar;

        impl Grammar<MiniLang> for UnannotatedGrammar {
            type Root = MiniRoot;

            fn parse<A: Allocator + Clone>(parser: &mut Parser<'_, '_, MiniLang, A>) {
                let mut open = 0_usize;
                while let Some(mut token) = parser.peek() {
                    token.start_node(MiniKind::Group);
                    token.commit();
                    open += 1;
                }
                for _ in 0..open {
                    parser.finish_node();
                }

                assert_eq!(parser.max_depth(), 0);
            }
        }

        let depth = 4_000_usize;
        let source = "a".repeat(depth);

        let doc = Parser::<MiniLang, _>::parse_in::<UnannotatedGrammar>(
            &source,
            ParserOptions::default(),
            Global,
        );
        assert!(doc.is_valid());
        assert_eq!(usize::from(doc.green().text_len()), depth);

        let tree = Parser::<MiniLang, _>::parse_in::<UnannotatedGrammar>(
            &source,
            ParserOptions::default(),
            Global,
        )
        .into_tree();
        assert_eq!(usize::from(tree.green().text_len()), depth);

        let handle = thread::Builder::new()
            .stack_size(128 * 1024)
            .spawn(move || {
                drop(doc);
                drop(tree);
            })
            .expect("thread spawn should succeed");
        handle
            .join()
            .expect("deep open-node drop should not overflow stack");
    }

    #[test]
    fn deep_checkpoint_chain_drop_on_small_stack() {
        struct ChainGrammar;

        impl Grammar<MiniLang> for ChainGrammar {
            type Root = MiniRoot;

            fn parse<A: Allocator + Clone>(parser: &mut Parser<'_, '_, MiniLang, A>) {
                let checkpoint = parser.checkpoint();
                let mut chain_depth = parser.peek().map_or(0_u32, |first| {
                    first.commit_node(MiniKind::Group);
                    1_u32
                });

                while let Some(mut next) = parser.peek() {
                    next.start_node_at(checkpoint, MiniKind::Group);
                    let parser = next.commit();
                    parser.finish_node();
                    chain_depth += 1;
                }

                parser.record_depth(chain_depth);
            }
        }

        let depth = 4_000_usize;
        let source = "a".repeat(depth);

        let doc = Parser::<MiniLang, _>::parse_in::<ChainGrammar>(
            &source,
            ParserOptions::default(),
            Global,
        );
        assert!(doc.is_valid());
        assert_eq!(usize::from(doc.green().text_len()), depth);

        let tree = Parser::<MiniLang, _>::parse_in::<ChainGrammar>(
            &source,
            ParserOptions::default(),
            Global,
        )
        .into_tree();
        assert_eq!(usize::from(tree.green().text_len()), depth);

        let handle = thread::Builder::new()
            .stack_size(128 * 1024)
            .spawn(move || {
                drop(doc);
                drop(tree);
            })
            .expect("thread spawn should succeed");
        handle
            .join()
            .expect("deep checkpoint chain drop should not overflow stack");
    }

    #[test]
    fn raw_trivia_adjacency() {
        // `raw_peek().commit()` on trivia must not advance `last_token_end`.
        let mut parser = Parser::<MiniLang, _>::new_in("a b", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);
        parser.peek().expect("first atom").commit();
        assert_eq!(parser.last_token_end(), TextSize::new(1));
        let space = parser.raw_peek().expect("whitespace");
        assert_eq!(space.kind(), MiniKind::Whitespace);
        space.commit();
        assert_eq!(parser.last_token_end(), TextSize::new(1));
        assert!(parser.peek_adjacent().is_none());
        let second = parser.peek().expect("second atom");
        assert_eq!(second.range(), TextRange::new(2.into(), 3.into()));
        second.commit();
        assert_eq!(parser.last_token_end(), TextSize::new(3));
        parser.finish_node();
        assert_eq!(parser.finish::<MiniRoot>().green().to_string(), "a b");

        // `raw_peek().commit_skipped()` on trivia must not advance `last_token_end`.
        let mut parser = Parser::<MiniLang, _>::new_in("a b", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);
        parser.peek().expect("first atom").commit();
        let space = parser.raw_peek().expect("whitespace");
        assert_eq!(space.kind(), MiniKind::Whitespace);
        space.commit_skipped();
        assert_eq!(parser.last_token_end(), TextSize::new(1));
        assert!(parser.peek_adjacent().is_none());
        parser.peek().expect("second atom").commit();
        assert_eq!(parser.last_token_end(), TextSize::new(3));
        parser.finish_node();
        assert_eq!(parser.finish::<MiniRoot>().green().to_string(), "a b");
    }

    #[test]
    fn peek_next_trivia() {
        let mut parser = Parser::<MiniLang, _>::new_in("a  ( b", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);

        let first = parser.peek().expect("first atom");
        let Ok(pair) = first.peek_next() else {
            panic!("`(` follows the first atom");
        };
        assert_eq!(pair.kinds(), [MiniKind::Atom, MiniKind::LParen]);

        // Extending the same token again reads the buffered pair.
        let Ok(pair) = pair.into_first().peek_next() else {
            panic!("`(` stays buffered");
        };
        assert_eq!(pair.kinds(), [MiniKind::Atom, MiniKind::LParen]);

        let open = pair.advance();
        assert_eq!(open.range(), TextRange::new(3.into(), 4.into()));

        let Ok(pair) = open.peek_next() else {
            panic!("the second atom follows `(`");
        };
        assert_eq!(pair.kinds(), [MiniKind::LParen, MiniKind::Atom]);

        let second = pair.advance_node(MiniKind::Group);
        assert_eq!(second.range(), TextRange::new(5.into(), 6.into()));
        second.commit();

        parser.finish_node();
        let doc = parser.finish::<MiniRoot>();
        assert_eq!(doc.green().to_string(), "a  ( b");

        // The whitespace behind `(` lands after the node that wraps it.
        let group = doc.tree().item().expect("root should contain a group");
        assert_eq!(group.text_range(), TextRange::new(3.into(), 4.into()));
    }

    #[test]
    fn peek_next_end_of_input() {
        let mut parser = Parser::<MiniLang, _>::new_in("a  ", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);

        let first = parser.peek().expect("first atom");
        let Err(first) = first.peek_next() else {
            panic!("only trivia follows the atom");
        };
        first.commit();

        assert!(parser.peek().is_none());
        parser.finish_node();
        assert_eq!(parser.finish::<MiniRoot>().green().to_string(), "a  ");
    }

    #[test]
    fn peek_next_lex_error() {
        let mut parser = Parser::<MiniLang, _>::new_in("a ?", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);

        let first = parser.peek().expect("first atom");
        let Ok(pair) = first.peek_next() else {
            panic!("an invalid token follows the atom");
        };
        assert_eq!(pair.kinds(), [MiniKind::Atom, MiniKind::Invalid]);

        // The error of the second token is reported when that token is committed.
        drop(pair.advance());
        assert_eq!(parser.errors(), []);

        parser.peek().expect("invalid token").commit();
        assert_eq!(
            parser.errors(),
            [(TextRange::new(2.into(), 3.into()), "bad byte")]
        );
    }

    #[test]
    fn trailing_tokens_lossless() {
        let doc =
            Parser::<MiniLang, _>::parse_in::<MiniGrammar>("()a", ParserOptions::default(), Global);
        assert_eq!(doc.green().to_string(), "()a");
    }

    #[cfg(debug_assertions)]
    #[test]
    #[should_panic(expected = "finished document must cover the full source text")]
    fn finish_incomplete_source() {
        let mut parser = Parser::<MiniLang, _>::new_in("ab", ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);
        parser.peek().expect("first atom").commit();
        parser.finish_node();
        drop(parser.finish::<MiniRoot>());
    }

    #[test]
    fn document_conversions_drop_errors() {
        use alloc::rc::Rc;
        use core::cell::Cell;

        use rowan::{GreenNode, GreenToken, NodeOrToken};

        use super::Document;

        struct DropError(Rc<Cell<usize>>);

        impl Drop for DropError {
            fn drop(&mut self) {
                self.0.set(self.0.get() + 1);
            }
        }

        #[derive(Copy, Clone)]
        struct DropToken;

        impl Token<DropLang> for DropToken {
            type Error = ();

            fn kind(self) -> MiniKind {
                MiniKind::Atom
            }

            fn range(self) -> TextRange {
                TextRange::empty(TextSize::new(0))
            }

            fn error(self) -> Option<()> {
                None
            }
        }

        struct DropLexer<'source>(&'source str);

        impl<'source> Lexer<'source, DropLang> for DropLexer<'source> {
            type Token = DropToken;

            fn source(&self) -> &'source str {
                self.0
            }

            fn next_token(&mut self) -> Option<DropToken> {
                None
            }
        }

        struct DropLang(!);

        impl Language for DropLang {
            type Error<A: Allocator> = DropError;
            type Lexer<'source> = DropLexer<'source>;
            type State = ();
            type Syntax = MiniKind;

            fn lexer(source: &str) -> DropLexer<'_> {
                DropLexer(source)
            }

            fn record_lex_error<'source, A>(
                _parser: &mut Parser<'source, '_, Self, A>,
                _token: LexerToken<'source, Self>,
                _error: LexerError<'source, Self>,
            ) where
                A: Allocator + Clone,
            {
            }
        }

        struct DropRoot(!);

        impl cst::TreeRoot<DropLang> for DropRoot {
            type Item<'tree> = ();

            fn extract(_root: cst::SyntaxNodeData<'_, DropLang>) -> Option<()> {
                Some(())
            }
        }

        let make_doc = |drops: &Rc<Cell<usize>>, deep: bool| {
            let root = GreenNode::new(
                MiniKind::Root.into_raw(),
                [NodeOrToken::Token(GreenToken::new(
                    MiniKind::Atom.into_raw(),
                    "a",
                ))],
            );
            let errors = vec![DropError(Rc::clone(drops)), DropError(Rc::clone(drops))];
            Document::<DropLang, DropRoot, Global>::new(root, errors, deep)
        };

        let drops = Rc::new(Cell::new(0));
        let tree = make_doc(&drops, false).into_tree();
        assert_eq!(drops.get(), 2);
        drop(tree);

        let green = make_doc(&drops, true).into_tree().into_green();
        assert_eq!(drops.get(), 4);
        drop(green);

        let green = make_doc(&drops, false).into_green();
        assert_eq!(drops.get(), 6);
        drop(green);

        drop(make_doc(&drops, false));
        assert_eq!(drops.get(), 8);

        drop(make_doc(&drops, true));
        assert_eq!(drops.get(), 10);
    }
}
