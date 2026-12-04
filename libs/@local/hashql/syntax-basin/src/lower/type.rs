use core::alloc::Allocator;

use hashql_ast::node::{
    id::NodeId,
    path::{Path, PathSegment},
    r#type::{
        IntersectionType, StructField, StructType, TupleField, TupleType, Type, TypeKind, UnionType,
    },
};
use hashql_core::symbol::{Ident, Symbol, sym};
use hashql_syntax_core::{SpanMapper, stack::ensure_sufficient_stack};
use text_size::TextRange;

use super::{
    Lowerer,
    path::{lower_ident, lower_path},
};
use crate::cst::{self, Node as _};

fn lower_special_type_path<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    range: TextRange,
    symbol: Symbol<'heap>,
) -> Type<'heap>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let heap = lowerer.heap();
    let span = lowerer.map_range(range);
    let mut segments = Vec::with_capacity_in(1, heap);
    segments.push(PathSegment {
        id: NodeId::PLACEHOLDER,
        span,
        name: Ident {
            span,
            value: symbol,
        },
        arguments: Vec::new_in(heap),
    });

    Type {
        id: NodeId::PLACEHOLDER,
        span,
        kind: TypeKind::Path(Path {
            id: NodeId::PLACEHOLDER,
            span,
            rooted: false,
            segments,
        }),
    }
}

fn lower_tuple_type<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    tuple: cst::r#type::TupleType<'_>,
) -> Option<Type<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut fields = Vec::new_in(lowerer.heap());
    for field in tuple.fields() {
        let r#type = lower_type(lowerer, field.r#type()?)?;
        let span = lowerer.map_range(field.text_range());
        fields.push(TupleField {
            id: NodeId::PLACEHOLDER,
            span,
            r#type,
        });
    }
    let span = lowerer.map_range(tuple.text_range());
    Some(Type {
        id: NodeId::PLACEHOLDER,
        span,
        kind: TypeKind::Tuple(TupleType {
            id: NodeId::PLACEHOLDER,
            span,
            fields,
        }),
    })
}

fn lower_struct_type<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    r#struct: cst::r#type::StructType<'_>,
) -> Option<Type<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    let mut fields = Vec::new_in(lowerer.heap());
    for field in r#struct.fields() {
        let name = lower_ident(lowerer, field.name()?)?;
        let r#type = lower_type(lowerer, field.r#type()?)?;
        let span = lowerer.map_range(field.text_range());
        fields.push(StructField {
            id: NodeId::PLACEHOLDER,
            span,
            name,
            r#type,
        });
    }
    let span = lowerer.map_range(r#struct.text_range());
    Some(Type {
        id: NodeId::PLACEHOLDER,
        span,
        kind: TypeKind::Struct(StructType {
            id: NodeId::PLACEHOLDER,
            span,
            fields,
        }),
    })
}

pub(crate) fn lower_type<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    node: cst::Type<'_>,
) -> Option<Type<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    ensure_sufficient_stack(|| match node {
        cst::Type::Infer(infer) => {
            let span = lowerer.map_range(infer.text_range());
            Some(Type {
                id: NodeId::PLACEHOLDER,
                span,
                kind: TypeKind::Infer,
            })
        }
        cst::Type::Never(never) => Some(lower_special_type_path(
            lowerer,
            never.text_range(),
            sym::symbol::exclamation,
        )),
        cst::Type::Unknown(unknown) => Some(lower_special_type_path(
            lowerer,
            unknown.text_range(),
            sym::symbol::question_mark,
        )),
        cst::Type::Path(path_node) => {
            let path = lower_path(lowerer, path_node.path()?)?;
            Some(Type {
                id: NodeId::PLACEHOLDER,
                span: path.span,
                kind: TypeKind::Path(path),
            })
        }
        cst::Type::Paren(paren) => {
            let mut inner = lower_type(lowerer, paren.inner()?)?;
            inner.span = lowerer.map_range(paren.text_range());
            Some(inner)
        }
        cst::Type::Tuple(tuple) => lower_tuple_type(lowerer, tuple),
        cst::Type::Struct(r#struct) => lower_struct_type(lowerer, r#struct),
        cst::Type::Union(union) => {
            let mut types = Vec::new_in(lowerer.heap());
            for member in union.members() {
                types.push(lower_type(lowerer, member)?);
            }
            let span = lowerer.map_range(union.text_range());
            Some(Type {
                id: NodeId::PLACEHOLDER,
                span,
                kind: TypeKind::Union(UnionType {
                    id: NodeId::PLACEHOLDER,
                    span,
                    types,
                }),
            })
        }
        cst::Type::Intersection(intersection) => {
            let mut types = Vec::new_in(lowerer.heap());
            for member in intersection.members() {
                types.push(lower_type(lowerer, member)?);
            }
            let span = lowerer.map_range(intersection.text_range());
            Some(Type {
                id: NodeId::PLACEHOLDER,
                span,
                kind: TypeKind::Intersection(IntersectionType {
                    id: NodeId::PLACEHOLDER,
                    span,
                    types,
                }),
            })
        }
    })
}
