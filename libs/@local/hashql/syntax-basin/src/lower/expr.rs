use core::alloc::Allocator;

use hashql_ast::node::{
    expr::{Expr, ExprKind, FieldExpr, IndexExpr, LiteralExpr},
    id::NodeId,
};
use hashql_core::{
    heap::SymbolAllocator as _,
    symbol::Ident,
    value::{self, Primitive},
};
use hashql_syntax_core::{SpanMapper, stack::ensure_sufficient_stack};

use super::{
    Lowerer,
    path::{lower_ident, lower_path},
};
use crate::{
    cst::{self, Node as _, Token as _},
    error::lexer::field_index_overflow,
};

fn canonical_unsigned_digits(digits: &str) -> &str {
    let trimmed = digits.trim_start_matches('0');
    if trimmed.is_empty() { "0" } else { trimmed }
}

pub(crate) fn lower_expr<'heap, M, A>(
    lowerer: &mut Lowerer<'heap, '_, M, A>,
    node: cst::Expr<'_>,
) -> Option<Expr<'heap>>
where
    M: SpanMapper,
    A: Allocator + Clone,
{
    ensure_sufficient_stack(|| match node {
        cst::Expr::Underscore(underscore) => {
            let span = lowerer.map_range(underscore.text_range());
            Some(Expr {
                id: NodeId::PLACEHOLDER,
                span,
                kind: ExprKind::Underscore,
            })
        }
        cst::Expr::Path(path_node) => {
            let path = lower_path(lowerer, path_node.path()?)?;
            Some(Expr {
                id: NodeId::PLACEHOLDER,
                span: path.span,
                kind: ExprKind::Path(path),
            })
        }
        cst::Expr::Field(field_node) => {
            let receiver = lower_expr(lowerer, field_node.receiver()?)?;
            let field = match field_node.selector()? {
                cst::FieldSelector::Named(ident) => lower_ident(lowerer, ident)?,
                cst::FieldSelector::Index(integer) => {
                    let digits = integer.text();
                    let span = lowerer.map_range(integer.text_range());
                    if digits.parse::<usize>().is_err() {
                        lowerer
                            .diagnostics
                            .push(field_index_overflow(span).generalize());
                        return None;
                    }
                    Ident {
                        span,
                        value: lowerer.heap().alloc_symbol(digits),
                    }
                }
            };
            let span = lowerer.map_range(field_node.text_range());
            let heap = lowerer.heap();
            Some(Expr {
                id: NodeId::PLACEHOLDER,
                span,
                kind: ExprKind::Field(FieldExpr {
                    id: NodeId::PLACEHOLDER,
                    span,
                    value: Box::new_in(receiver, heap),
                    field,
                }),
            })
        }
        cst::Expr::Index(index_node) => {
            let receiver = lower_expr(lowerer, index_node.receiver()?)?;
            let index = match index_node.key()? {
                cst::IndexKey::Literal(integer) => {
                    let span = lowerer.map_range(integer.text_range());
                    let digits = canonical_unsigned_digits(integer.text());
                    let symbol = lowerer.heap().alloc_symbol(digits);
                    Expr {
                        id: NodeId::PLACEHOLDER,
                        span,
                        kind: ExprKind::Literal(LiteralExpr {
                            id: NodeId::PLACEHOLDER,
                            span,
                            kind: Primitive::Integer(value::Integer::new_unchecked(symbol)),
                            r#type: None,
                        }),
                    }
                }
                cst::IndexKey::Expr(expr) => lower_expr(lowerer, expr)?,
            };
            let span = lowerer.map_range(index_node.text_range());
            let heap = lowerer.heap();
            Some(Expr {
                id: NodeId::PLACEHOLDER,
                span,
                kind: ExprKind::Index(IndexExpr {
                    id: NodeId::PLACEHOLDER,
                    span,
                    value: Box::new_in(receiver, heap),
                    index: Box::new_in(index, heap),
                }),
            })
        }
    })
}
