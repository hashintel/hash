use hashql_core::id::{Id as _, IdArrayVec};
use text_size::TextRange;

use crate::{
    Language,
    lexer::{Lexer, Token},
    syntax_kind::SyntaxKind as _,
};

hashql_core::id::newtype! {
    pub(super) struct TriviaSlot(u8 is 0..=3)
}

pub(super) const INLINE_TRIVIA_CAP: usize = 4;

const _: () = assert!((TriviaSlot::MAX.get() as usize) + 1 == INLINE_TRIVIA_CAP);

pub(super) enum TriviaGap<T> {
    Inline(IdArrayVec<TriviaSlot, T, INLINE_TRIVIA_CAP>),
    Spill(TextRange),
}

impl<T> TriviaGap<T> {
    #[inline]
    pub(super) const fn new() -> Self {
        Self::Inline(IdArrayVec::new())
    }

    #[inline]
    pub(super) fn push<L>(&mut self, token: T)
    where
        L: Language + ?Sized,
        T: Token<L>,
    {
        match self {
            Self::Inline(tokens) => {
                if let Err(token) = tokens.try_push(token) {
                    let start = tokens
                        .first()
                        .map_or_else(|| token.range().start(), |first| first.range().start());

                    let range = token.range().cover_offset(start);
                    *self = Self::Spill(range);
                }
            }
            Self::Spill(range) => {
                *range = range.cover(token.range());
            }
        }
    }

    pub(super) fn pop_front<'source, L>(&mut self, lexer: &L::Lexer<'source>) -> Option<T>
    where
        L: Language + ?Sized,
        T: Token<L>,
        L::Lexer<'source>: Lexer<'source, L, Token = T>,
    {
        match self {
            Self::Inline(tokens) => tokens.pop_front(),
            Self::Spill(range) => {
                if range.is_empty() {
                    *self = Self::Inline(IdArrayVec::new());
                    return None;
                }

                let mut replay = lexer.fork_at(range.start());
                let Some(token) = replay.next_token() else {
                    *self = Self::Inline(IdArrayVec::new());
                    return None;
                };

                let next_start = token.range().end();
                if next_start < range.end() {
                    *range = TextRange::new(next_start, range.end());
                } else {
                    *self = Self::Inline(IdArrayVec::new());
                }

                Some(token)
            }
        }
    }
}

pub(super) enum LookaheadTail<T> {
    Empty,
    Ahead { gap: TriviaGap<T>, second: T },
    EofTrivia(TriviaGap<T>),
}

impl<T> LookaheadTail<T> {
    #[inline]
    pub(super) const fn is_empty(&self) -> bool {
        matches!(self, Self::Empty)
    }

    #[inline(never)]
    pub(super) fn fill_second<'source, L>(&mut self, lexer: &mut L::Lexer<'source>) -> Option<T>
    where
        L: Language + ?Sized,
        T: Token<L>,
        L::Lexer<'source>: Lexer<'source, L, Token = T>,
    {
        match *self {
            Self::Ahead { second, .. } => return Some(second),
            Self::EofTrivia(_) => return None,
            Self::Empty => {}
        }

        let mut gap = TriviaGap::new();
        while let Some(token) = lexer.next_token() {
            if !token.kind().is_trivia() {
                *self = Self::Ahead { gap, second: token };
                return Some(token);
            }

            gap.push::<L>(token);
        }

        *self = Self::EofTrivia(gap);
        None
    }

    #[cold]
    #[inline(never)]
    pub(super) fn pop_raw_front<'source, L>(&mut self, lexer: &L::Lexer<'source>) -> Option<T>
    where
        L: Language + ?Sized,
        T: Token<L>,
        L::Lexer<'source>: Lexer<'source, L, Token = T>,
    {
        match self {
            Self::Empty => None,
            Self::Ahead { gap, second } => {
                if let Some(trivia) = gap.pop_front::<L>(lexer) {
                    return Some(trivia);
                }

                let second = *second;
                *self = Self::Empty;
                Some(second)
            }
            Self::EofTrivia(gap) => {
                if let Some(trivia) = gap.pop_front::<L>(lexer) {
                    return Some(trivia);
                }

                *self = Self::Empty;
                None
            }
        }
    }
}
