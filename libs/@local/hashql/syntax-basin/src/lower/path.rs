use core::alloc::Allocator;

use hashql_ast::node::{
    generic::{GenericArgument, GenericConstraint},
    id::NodeId,
    path::{Path, PathSegment, PathSegmentArgument},
};
use hashql_core::symbol::Ident;
use hashql_syntax_core::{SpanMapper, SyntaxKind as _};

use super::{Lowerer, r#type::lower_type};
use crate::cst::{self, Node as _, Token as _};

pub(crate) fn lower_ident<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    node: cst::IdentNode<'_>,
) -> Option<Ident<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut tokens = node
        .data()
        .tokens()
        .filter(|token| !token.kind().is_trivia());
    let first = tokens.next()?;

    let value = if let Some(second) = tokens.next() {
        let mut combined: Vec<u8, _> =
            Vec::with_capacity_in(usize::from(node.text_range().len()), lowerer.alloc.clone());
        combined.extend_from_slice(first.text().as_bytes());
        combined.extend_from_slice(second.text().as_bytes());
        for rest in tokens {
            combined.extend_from_slice(rest.text().as_bytes());
        }
        let text = core::str::from_utf8(&combined)
            .unwrap_or_else(|_| unreachable!("concatenated UTF-8 tokens stay valid UTF-8"));
        lowerer.intern_nfc(text)
    } else if let Some(quoted) = cst::QuotedIdentToken::cast(first) {
        lowerer.intern_nfc(quoted.interior())
    } else {
        lowerer.intern_nfc(first.text())
    };

    let span = lowerer.map_range(node.text_range());
    Some(Ident { span, value })
}

pub(crate) fn lower_path<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    node: cst::Path<'_>,
) -> Option<Path<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let heap = lowerer.heap();
    let rooted = node.is_rooted();
    let mut segments = Vec::new_in(heap);

    for segment in node.segments() {
        segments.push(lower_path_segment(lowerer, segment)?);
    }

    if segments.is_empty() {
        return None;
    }

    let span = lowerer.map_range(node.text_range());
    Some(Path {
        id: NodeId::PLACEHOLDER,
        span,
        rooted,
        segments,
    })
}

fn lower_path_segment<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    node: cst::PathSegment<'_>,
) -> Option<PathSegment<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let name = lower_ident(lowerer, node.name()?)?;
    let mut arguments = Vec::new_in(lowerer.heap());

    if let Some(arg_list) = node.generic_args() {
        for item in arg_list.items() {
            let argument = match item {
                cst::GenericItem::Argument(arg) => {
                    let r#type = lower_type(lowerer, arg.r#type()?)?;
                    let span = lowerer.map_range(arg.text_range());
                    PathSegmentArgument::Argument(GenericArgument {
                        id: NodeId::PLACEHOLDER,
                        span,
                        r#type,
                    })
                }
                cst::GenericItem::Constraint(constraint) => {
                    let param_name = lower_ident(lowerer, constraint.name()?)?;
                    let bound = lower_type(lowerer, constraint.bound()?)?;
                    let span = lowerer.map_range(constraint.text_range());
                    PathSegmentArgument::Constraint(GenericConstraint {
                        id: NodeId::PLACEHOLDER,
                        span,
                        name: param_name,
                        bound: Some(bound),
                    })
                }
            };
            arguments.push(argument);
        }
    }

    let span = lowerer.map_range(node.text_range());
    Some(PathSegment {
        id: NodeId::PLACEHOLDER,
        span,
        name,
        arguments,
    })
}
