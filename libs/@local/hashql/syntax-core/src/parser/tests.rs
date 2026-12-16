use alloc::alloc::Global;
use core::{
    alloc::Allocator,
    fmt::{self, Display},
};
use std::thread;

use text_size::{TextRange, TextSize};

use super::{
    Grammar, Language, LexerError, LexerToken, ParseCache, Parser, ParserOptions,
    lookahead::INLINE_TRIVIA_CAP,
};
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
    BadTrivia,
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
        matches!(self, Self::Whitespace | Self::BadTrivia)
    }
}

impl Display for MiniKind {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str(match self {
            Self::LParen => "`(`",
            Self::RParen => "`)`",
            Self::Atom => "atom",
            Self::Whitespace => "whitespace",
            Self::BadTrivia => "bad trivia",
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

    fn fork_at(&self, offset: TextSize) -> Self {
        let index = usize::from(offset);
        assert!(
            self.source.is_char_boundary(index),
            "fork offset must lie on a UTF-8 boundary"
        );

        Self {
            source: self.source,
            eof: self.eof,
            offset: index,
        }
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
            b'!' => (MiniKind::BadTrivia, Some("bad trivia")),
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
                    | MiniKind::BadTrivia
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

    // Extending the same token again reuses the buffered pair.
    let Ok(pair) = pair.into_first().peek_next() else {
        panic!("`(` remains buffered");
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

    // The whitespace after `(` is emitted after the node wrapping `(`.
    let group = doc.tree().item().expect("root should contain a group");
    assert_eq!(group.text_range(), TextRange::new(3.into(), 4.into()));
}

#[test]
fn peek_next_inline_and_spill_gap_boundaries() {
    // Exercise 0 through `INLINE_TRIVIA_CAP + 4` trivia tokens (crossing inline -> spill).
    for gap_len in 0..=(INLINE_TRIVIA_CAP + 4) {
        let mut source = String::with_capacity(gap_len + 3);
        source.push('a');
        for index in 0..gap_len {
            source.push(if index == (gap_len >> 1) { '!' } else { ' ' });
        }
        source.push('b');
        source.push('c');

        // Advance path.
        let mut parser = Parser::<MiniLang, _>::new_in(&source, ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);
        {
            let first = parser.peek().expect("first atom");
            let Ok(pair) = first.peek_next() else {
                panic!("`b` follows `a`");
            };
            assert_eq!(pair.kinds(), [MiniKind::Atom, MiniKind::Atom]);
        }
        assert_eq!(parser.errors(), []);

        let Ok(pair) = parser.peek().expect("first atom").peek_next() else {
            panic!("`b` stays buffered");
        };
        let second = pair.advance();
        assert_eq!(
            usize::from(second.range().start()),
            gap_len + 1,
            "gap_len = {gap_len}"
        );
        second.commit();
        if gap_len > 0 {
            assert_eq!(parser.errors().len(), 1, "gap_len = {gap_len}");
        }
        parser.peek().expect("third atom").commit();
        parser.finish_node();
        assert_eq!(parser.finish::<MiniRoot>().green().to_string(), source);

        // Drop `pair`, commit `a`, then drain through `raw_peek` and `peek`.
        let mut parser = Parser::<MiniLang, _>::new_in(&source, ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);
        let first = parser.peek().expect("first atom");
        let Ok(pair) = first.peek_next() else {
            panic!("`b` follows `a`");
        };
        let first = pair.into_first();
        first.commit();

        if gap_len > 0 {
            assert!(parser.peek_adjacent().is_none());
            // `peek_adjacent` populated `lookahead` with the first trivia token; drain one more
            // raw token manually before letting `peek` flush the remainder.
            let raw = parser.raw_peek().expect("first trivia");
            assert!(raw.kind().is_trivia());
            raw.commit();
        } else {
            let adjacent = parser.peek_adjacent().expect("`b` is adjacent to `a`");
            assert_eq!(adjacent.range(), TextRange::new(1.into(), 2.into()));
        }

        let second = parser.peek().expect("second atom");
        assert_eq!(usize::from(second.range().start()), gap_len + 1);
        second.commit();
        parser.peek().expect("third atom").commit();
        parser.finish_node();
        let doc = parser.finish::<MiniRoot>();
        assert_eq!(doc.green().to_string(), source);
        assert_eq!(doc.errors().len(), usize::from(gap_len > 0));
    }
}

#[test]
fn peek_next_end_of_input_inline_and_spill() {
    for trailing_len in [0, 2, INLINE_TRIVIA_CAP, INLINE_TRIVIA_CAP + 3] {
        let mut source = String::with_capacity(trailing_len + 1);
        source.push('a');
        for index in 0..trailing_len {
            source.push(if index == 0 { '!' } else { ' ' });
        }

        let mut parser = Parser::<MiniLang, _>::new_in(&source, ParserOptions::default(), Global);
        parser.start_node_raw(MiniKind::Root);

        let first = parser.peek().expect("first atom");
        let Err(first) = first.peek_next() else {
            panic!("only trivia follows the atom");
        };
        // Repeating `peek_next` reuses the cached EOF state.
        let Err(first) = first.peek_next() else {
            panic!("EOF remains cached");
        };
        first.commit();

        assert!(parser.peek().is_none());
        assert!(parser.peek().is_none());
        parser.finish_node();
        let doc = parser.finish::<MiniRoot>();
        assert_eq!(doc.green().to_string(), source);
        assert_eq!(doc.errors().len(), usize::from(trailing_len > 0));
    }
}

#[test]
fn raw_peek_drains_spilled_ahead_and_eof_gaps() {
    let ahead_source = "a   !   b";
    let mut parser = Parser::<MiniLang, _>::new_in(ahead_source, ParserOptions::default(), Global);
    parser.start_node_raw(MiniKind::Root);

    let first = parser.peek().expect("first atom");
    let Ok(pair) = first.peek_next() else {
        panic!("`b` follows spilled trivia");
    };
    pair.into_first().commit();

    // Drain every spilled trivia token through `raw_peek`, and verify `peek_next` from a trivia
    // token mid-spill sees the buffered second syntactic token.
    let mut drained_trivia = 0;
    while let Some(raw) = parser.raw_peek() {
        if !raw.kind().is_trivia() {
            assert_eq!(raw.kind(), MiniKind::Atom);
            assert_eq!(raw.range(), TextRange::new(8.into(), 9.into()));
            raw.commit();
            break;
        }

        if drained_trivia == 2 {
            let Ok(pair) = raw.peek_next() else {
                panic!("`b` follows mid-spill trivia");
            };
            assert_eq!(pair.kinds(), [MiniKind::Whitespace, MiniKind::Atom]);
            pair.into_first().commit();
        } else {
            raw.commit();
        }
        drained_trivia += 1;
    }
    assert_eq!(drained_trivia, 7);
    assert!(parser.raw_peek().is_none());
    parser.finish_node();
    let doc = parser.finish::<MiniRoot>();
    assert_eq!(doc.green().to_string(), ahead_source);
    assert_eq!(doc.errors().len(), 1);

    let eof_source = "a   !   ";
    let mut parser = Parser::<MiniLang, _>::new_in(eof_source, ParserOptions::default(), Global);
    parser.start_node_raw(MiniKind::Root);

    let first = parser.peek().expect("first atom");
    let Err(first) = first.peek_next() else {
        panic!("only spilled trivia follows `a`");
    };
    first.commit();

    let mut eof_trivia = 0;
    while let Some(raw) = parser.raw_peek() {
        assert!(raw.kind().is_trivia());
        let Err(raw) = raw.peek_next() else {
            panic!("mid-spill trailing trivia still precedes EOF");
        };
        raw.commit();
        eof_trivia += 1;
    }
    assert_eq!(eof_trivia, 7);
    parser.finish_node();
    let doc = parser.finish::<MiniRoot>();
    assert_eq!(doc.green().to_string(), eof_source);
    assert_eq!(doc.errors().len(), 1);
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
fn deep_open_nodes_drop_on_small_stack() {
    struct UnannotatedGrammar;

    impl Grammar<MiniLang> for UnannotatedGrammar {
        type Root = MiniRoot;

        fn parse<A>(parser: &mut Parser<'_, '_, MiniLang, A>)
        where
            A: Allocator + Clone,
        {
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

        fn parse<A>(parser: &mut Parser<'_, '_, MiniLang, A>)
        where
            A: Allocator + Clone,
        {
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

    let doc =
        Parser::<MiniLang, _>::parse_in::<ChainGrammar>(&source, ParserOptions::default(), Global);
    assert!(doc.is_valid());
    assert_eq!(usize::from(doc.green().text_len()), depth);

    let tree =
        Parser::<MiniLang, _>::parse_in::<ChainGrammar>(&source, ParserOptions::default(), Global)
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

        fn fork_at(&self, _offset: TextSize) -> Self {
            Self(self.0)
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
