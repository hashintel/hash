use super::{Node, StringToken, SyntaxNode, kind};
use crate::syntax_kind::SyntaxKind;

pub(crate) type InputEntry<'tree, T> = SyntaxNode<'tree, kind::InputEntry<T>>;

impl<'tree, T> InputEntry<'tree, T> {
    #[must_use]
    pub(crate) fn key(self) -> Option<StringToken<'tree>> {
        self.data().first_token()
    }
}

impl<'tree, T> InputEntry<'tree, T>
where
    T: Node<'tree, Syntax = SyntaxKind>,
{
    #[must_use]
    pub(crate) fn value(self) -> Option<T> {
        self.data().child_node()
    }
}

pub(crate) type Inputs<'tree, T> = SyntaxNode<'tree, kind::Inputs<T>>;

impl<'tree, T> Inputs<'tree, T>
where
    T: 'tree,
{
    pub(crate) fn entries(self) -> impl Iterator<Item = InputEntry<'tree, T>> + 'tree {
        self.data().child_nodes()
    }
}
