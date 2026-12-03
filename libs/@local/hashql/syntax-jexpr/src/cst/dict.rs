use core::fmt;

use super::{Expr, Node, StringToken, SyntaxNode, SyntaxNodeData, TypeField, kind};
use crate::{syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

pub(crate) type DictObjectEntry<'tree, T> = SyntaxNode<'tree, kind::DictObjectEntry<T>>;

impl<'tree, T> DictObjectEntry<'tree, T> {
    #[must_use]
    pub(crate) fn key(self) -> Option<StringToken<'tree>> {
        self.data().first_token()
    }
}

impl<'tree, T> DictObjectEntry<'tree, T>
where
    T: Node<'tree, Syntax = SyntaxKind>,
{
    #[must_use]
    pub(crate) fn value(self) -> Option<T> {
        self.data().child_node()
    }
}

pub(crate) type DictObjectBody<'tree, T> = SyntaxNode<'tree, kind::DictObjectBody<T>>;

impl<'tree, T> DictObjectBody<'tree, T>
where
    T: 'tree,
{
    pub(crate) fn entries(self) -> impl Iterator<Item = DictObjectEntry<'tree, T>> + 'tree {
        self.data().child_nodes()
    }
}

pub(crate) type DictArrayEntry<'tree, T> = SyntaxNode<'tree, kind::DictArrayEntry<T>>;

impl<'tree, T> DictArrayEntry<'tree, T>
where
    T: Node<'tree, Syntax = SyntaxKind> + 'tree,
{
    pub(crate) fn items(self) -> impl Iterator<Item = T> + 'tree {
        self.data().child_nodes()
    }
}

pub(crate) type DictArrayBody<'tree, T> = SyntaxNode<'tree, kind::DictArrayBody<T>>;

impl<'tree, T> DictArrayBody<'tree, T>
where
    T: 'tree,
{
    pub(crate) fn entries(self) -> impl Iterator<Item = DictArrayEntry<'tree, T>> + 'tree {
        self.data().child_nodes()
    }
}

pub(crate) enum DictBody<'tree, T> {
    Object(DictObjectBody<'tree, T>),
    Array(DictArrayBody<'tree, T>),
}

impl<'tree, T> Node<'tree> for DictBody<'tree, T> {
    type Syntax = SyntaxKind;

    const SYNTAX_KINDS: SyntaxKindSet = SyntaxKindSet::from_union(&[
        DictObjectBody::<Self>::SYNTAX_KINDS,
        DictArrayBody::<Self>::SYNTAX_KINDS,
    ]);

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "only dictionary body node kinds cast to DictBody"
    )]
    fn cast(syntax: SyntaxNodeData<'tree>) -> Option<Self> {
        match syntax.kind() {
            SyntaxKind::DictObjectBody => DictObjectBody::cast(syntax).map(Self::Object),
            SyntaxKind::DictArrayBody => DictArrayBody::cast(syntax).map(Self::Array),
            _ => None,
        }
    }

    fn syntax(self) -> SyntaxNodeData<'tree> {
        match self {
            Self::Object(node) => node.syntax(),
            Self::Array(node) => node.syntax(),
        }
    }
}

impl<T> fmt::Debug for DictBody<'_, T> {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Object(node) => fmt.debug_tuple("Object").field(node).finish(),
            Self::Array(node) => fmt.debug_tuple("Array").field(node).finish(),
        }
    }
}

impl<T> Copy for DictBody<'_, T> {}

impl<T> Clone for DictBody<'_, T> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<T> PartialEq for DictBody<'_, T> {
    fn eq(&self, other: &Self) -> bool {
        self.syntax() == other.syntax()
    }
}

impl<T> Eq for DictBody<'_, T> {}

pub(crate) type DictField<'tree, T> = SyntaxNode<'tree, kind::DictField<T>>;

impl<'tree, T> DictField<'tree, T> {
    #[must_use]
    pub(crate) fn body(self) -> Option<DictBody<'tree, T>> {
        self.data().child_node()
    }
}

pub(crate) type Dict<'tree, T> = SyntaxNode<'tree, kind::Dict<T>>;

impl<'tree, T> Dict<'tree, T> {
    #[must_use]
    pub(crate) fn field(self) -> Option<DictField<'tree, T>> {
        self.data().child_node()
    }
}

impl<'tree> Dict<'tree, Expr<'tree>> {
    #[must_use]
    pub(crate) fn type_field(self) -> Option<TypeField<'tree>> {
        self.data().child_node()
    }
}
