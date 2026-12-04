use core::{alloc::Allocator, ops::ControlFlow};

use super::{
    Grammar, Parser, PeekToken, json,
    recovery::{self, ObjectEntry},
    value::{ValueGrammar, parse_value},
};
use crate::{
    cst,
    error::{EofContext, GrammarKind, UnexpectedTokenContext},
    syntax_kind::{SyntaxKind, T},
    syntax_kind_set::SyntaxKindSet,
};

pub(crate) struct InputsGrammar;

impl Grammar for InputsGrammar {
    type Root = cst::InputsRoot;

    const ALLOW_TYPE_ANNOTATIONS: bool = ValueGrammar::ALLOW_TYPE_ANNOTATIONS;
    const ITEM_FIRST: SyntaxKindSet = ValueGrammar::ITEM_FIRST;
    const KIND: GrammarKind = GrammarKind::Inputs;

    fn parse_root<A>(parser: &mut Parser<'_, Self, A>)
    where
        Self: Sized,
        A: Allocator + Clone,
    {
        parse_inputs(parser);
    }

    fn parse_item<A>(parser: &mut Parser<'_, Self, A>)
    where
        Self: Sized,
        A: Allocator + Clone,
    {
        parse_value(parser);
    }
}

fn parse_inputs<G, A>(parser: &mut Parser<'_, G, A>)
where
    G: Grammar,
    A: Allocator + Clone,
{
    let Some(token) = parser.peek() else {
        parser.record_eof(SyntaxKindSet::from_kind(T!['{']), EofContext::Document);
        return;
    };

    let kind = token.kind();
    if kind == T!['{'] {
        parse_inputs_body(token);
    } else {
        let range = token.range();
        recovery::report_unexpected(
            parser,
            range,
            kind,
            SyntaxKindSet::from_kind(T!['{']),
            UnexpectedTokenContext::InputsRoot,
        );
        if !SyntaxKindSet::ITEM_BOUNDARY.contains(kind) {
            json::parse_json_value(parser);
        }
    }
}

fn parse_inputs_body<G, A>(mut open: PeekToken<'_, '_, G, A>)
where
    G: Grammar,
    A: Allocator + Clone,
{
    open.start_node(SyntaxKind::Inputs);
    let open_range = open.range();
    let parser = open.commit();

    let mut index = 0_usize;
    while let ControlFlow::Continue(ObjectEntry { mut key, .. }) =
        recovery::next_object_entry(parser, open_range, index)
    {
        index += 1;

        key.start_node(SyntaxKind::InputEntry);
        let key_range = key.range();
        let parser = key.commit();

        recovery::parse_object_field_value(parser, key_range, |parser| {
            parser.nested(G::parse_item);
        });

        parser.finish_node();
    }

    parser.finish_node();
}
