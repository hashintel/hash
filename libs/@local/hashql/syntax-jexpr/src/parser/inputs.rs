use core::{alloc::Allocator, ops::ControlFlow};

use super::{
    Grammar, Parser, PeekToken, json, nested, record_eof,
    recovery::{self, ObjectEntry},
    value::{ValueGrammar, parse_value},
};
use crate::{
    cst,
    error::{EofContext, GrammarKind, UnexpectedTokenContext},
    syntax_kind::{SyntaxKind, T},
    syntax_kind_set::{self, SyntaxKindSet},
};

pub(crate) struct InputsGrammar;

impl Grammar for InputsGrammar {
    type Root = cst::InputsRoot;

    const ALLOW_TYPE_ANNOTATIONS: bool = ValueGrammar::ALLOW_TYPE_ANNOTATIONS;
    const ITEM_FIRST: SyntaxKindSet = ValueGrammar::ITEM_FIRST;
    const KIND: GrammarKind = GrammarKind::Inputs;

    fn parse_root<A>(parser: &mut Parser<'_, '_, A>)
    where
        Self: Sized,
        A: Allocator + Clone,
    {
        parse_inputs::<Self, _>(parser);
    }

    fn parse_item<A>(parser: &mut Parser<'_, '_, A>)
    where
        Self: Sized,
        A: Allocator + Clone,
    {
        parse_value::<Self, _>(parser);
    }
}

fn parse_inputs<G, A>(parser: &mut Parser<'_, '_, A>)
where
    G: Grammar,
    A: Allocator + Clone,
{
    let Some(token) = parser.peek() else {
        record_eof(
            parser,
            SyntaxKindSet::from_kind(T!['{']),
            EofContext::Document,
        );
        return;
    };

    let kind = token.kind();
    if kind == T!['{'] {
        parse_inputs_body::<G, _>(token);
    } else {
        let range = token.range();
        recovery::report_unexpected(
            parser,
            range,
            kind,
            SyntaxKindSet::from_kind(T!['{']),
            UnexpectedTokenContext::InputsRoot,
        );
        if !syntax_kind_set::ITEM_BOUNDARY.contains(kind) {
            json::parse_json_value(parser);
        }
    }
}

fn parse_inputs_body<G, A>(mut open: PeekToken<'_, '_, '_, A>)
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

        recovery::parse_object_field_value::<G, _>(parser, key_range, |parser| {
            nested(parser, G::parse_item);
        });

        parser.finish_node();
    }

    parser.finish_node();
}
