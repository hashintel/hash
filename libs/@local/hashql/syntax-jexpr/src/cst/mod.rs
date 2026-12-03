//! Borrowed concrete syntax tree views over Rowan green nodes.
//!
//! Built on [`hashql_syntax_core::cst`] with crate-local [`SyntaxNode`] and [`SyntaxToken`]
//! wrappers so each J-Expr CST node carries inherent accessor methods.

pub(crate) use hashql_syntax_core::cst::{Node, Token, TreeRoot};

use crate::syntax_kind::SyntaxKind;

mod constructor;
mod dict;
mod expr;
mod inputs;
pub(crate) mod kind;
mod token;
mod value;

pub(crate) use self::{
    constructor::{List, ListBody, Literal, LiteralValue, Struct, StructBody, Tuple, TupleBody},
    dict::{Dict, DictArrayBody, DictBody, DictObjectBody},
    expr::{CallArg, CallExpr, Expr, LabeledArgEntry, PathExpr, ShorthandLabeledArg},
    inputs::Inputs,
    token::{LiteralToken, StringToken},
    value::Value,
};

pub(crate) type SyntaxTokenData<'tree> =
    hashql_syntax_core::cst::SyntaxTokenData<'tree, SyntaxKind>;

pub(crate) type SyntaxNodeData<'tree> = hashql_syntax_core::cst::SyntaxNodeData<'tree, SyntaxKind>;

hashql_syntax_core::define_cst_wrappers!(pub(crate), SyntaxKind);

pub(crate) struct ExprRoot(!);

impl TreeRoot for ExprRoot {
    type Item<'tree> = Expr<'tree>;
    type Syntax = SyntaxKind;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}

pub(crate) struct ValueRoot(!);

impl TreeRoot for ValueRoot {
    type Item<'tree> = Value<'tree>;
    type Syntax = SyntaxKind;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}

pub(crate) struct InputsRoot(!);

impl TreeRoot for InputsRoot {
    type Item<'tree> = Inputs<'tree, Value<'tree>>;
    type Syntax = SyntaxKind;

    fn extract(root: SyntaxNodeData<'_>) -> Option<Self::Item<'_>> {
        root.child_node()
    }
}

pub(crate) type TypeAnnotation<'tree> = SyntaxNode<'tree, kind::TypeAnnotation>;

impl<'tree> TypeAnnotation<'tree> {
    #[must_use]
    pub(crate) fn token(self) -> Option<StringToken<'tree>> {
        self.data().first_token()
    }
}

pub(crate) type TypeField<'tree> = SyntaxNode<'tree, kind::TypeField>;

impl<'tree> TypeField<'tree> {
    #[must_use]
    pub(crate) fn key(self) -> Option<StringToken<'tree>> {
        self.data().first_token()
    }

    #[must_use]
    pub(crate) fn annotation(self) -> Option<TypeAnnotation<'tree>> {
        self.data().child_node()
    }
}
