use core::alloc::Allocator;

use super::{Grammar, Parser, object, record_eof, recovery};
use crate::{
    cst,
    error::{EofContext, GrammarKind},
    syntax_kind::T,
    syntax_kind_set::SyntaxKindSet,
};

pub(crate) struct ValueGrammar;

impl Grammar for ValueGrammar {
    type Root = cst::ValueRoot;

    const ALLOW_TYPE_ANNOTATIONS: bool = false;
    const ITEM_FIRST: SyntaxKindSet = SyntaxKindSet::from_kind(T!['{']);
    const KIND: GrammarKind = GrammarKind::Value;

    fn parse_item<A>(parser: &mut Parser<'_, '_, A>)
    where
        Self: Sized,
        A: Allocator + Clone,
    {
        parse_value::<Self, _>(parser);
    }
}

pub(crate) fn parse_value<G, A>(parser: &mut Parser<'_, '_, A>)
where
    G: Grammar,
    A: Allocator + Clone,
{
    let Some(token) = parser.peek() else {
        record_eof(parser, G::ITEM_FIRST, EofContext::Document);
        return;
    };

    let kind = token.kind();
    if kind == T!['{'] {
        object::parse_object::<G, _>(token);
    } else {
        recovery::recover_unexpected_item::<G, _>(parser);
    }
}
