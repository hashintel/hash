pub(crate) use hashql_syntax_core::cst::{Node, NodeKind, Token, TokenKind, TreeRoot};

use crate::{parser::Basin, syntax_kind::SyntaxKind};

pub(crate) mod expr;
pub(crate) mod path;
pub(crate) mod token;
pub(crate) mod r#type;

pub(crate) use self::{
    expr::{Expr, FieldSelector, IndexKey},
    path::{GenericItem, IdentNode, Path, PathSegment},
    token::{IntegerToken, QuotedIdentToken},
    r#type::Type,
};

pub(crate) type SyntaxNodeData<'tree> = hashql_syntax_core::cst::SyntaxNodeData<'tree, Basin>;

hashql_syntax_core::define_cst_wrappers!(pub(crate), Basin);

pub(crate) mod kind {
    use super::{Basin, NodeKind, SyntaxKind};

    macro_rules! node_kind {
        ($($name:ident => $kind:ident),* $(,)?) => {
            $(
                pub(crate) struct $name(!);

                impl NodeKind<Basin> for $name {
                    const KIND: SyntaxKind = SyntaxKind::$kind;
                    const NAME: &'static str = stringify!($name);
                }
            )*
        };
    }

    node_kind! {
        IdentNode => IdentNode,
        Path => Path,
        PathSegment => PathSegment,
        GenericArgList => GenericArgList,
        GenericArg => GenericArg,
        GenericConstraint => GenericConstraint,
        InferType => InferType,
        NeverType => NeverType,
        UnknownType => UnknownType,
        PathType => PathType,
        ParenType => ParenType,
        TupleType => TupleType,
        TupleField => TupleField,
        StructType => StructType,
        StructField => StructField,
        UnionType => UnionType,
        IntersectionType => IntersectionType,
        UnderscoreExpr => UnderscoreExpr,
        PathExpr => PathExpr,
        FieldExpr => FieldExpr,
        IndexExpr => IndexExpr,
    }
}

pub(crate) struct IdentRoot(!);

impl TreeRoot<Basin> for IdentRoot {
    type Item<'tree> = IdentNode<'tree>;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}

pub(crate) struct PathRoot(!);

impl TreeRoot<Basin> for PathRoot {
    type Item<'tree> = Path<'tree>;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}

pub(crate) struct TypeRoot(!);

impl TreeRoot<Basin> for TypeRoot {
    type Item<'tree> = Type<'tree>;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}

pub(crate) struct ExprRoot(!);

impl TreeRoot<Basin> for ExprRoot {
    type Item<'tree> = Expr<'tree>;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}
