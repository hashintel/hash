pub(crate) use hashql_syntax_core::cst::{Node, Token, TreeRoot};

use crate::parser::Basin;

pub(crate) mod expr;
pub(crate) mod kind;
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
