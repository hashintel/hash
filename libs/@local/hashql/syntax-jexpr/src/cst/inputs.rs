use super::{Node, StringToken, SyntaxNode, kind};

pub(crate) type Inputs<'tree, T> = SyntaxNode<'tree, kind::Inputs<T>>;

impl<'tree, T> Inputs<'tree, T> {
    pub(crate) fn entries(&self) -> impl Iterator<Item = InputEntry<'tree, T>> + '_ {
        self.data.child_nodes()
    }
}

pub(crate) type InputEntry<'tree, T> = SyntaxNode<'tree, kind::InputEntry<T>>;

impl<'tree, T> InputEntry<'tree, T> {
    pub(crate) fn key(self) -> Option<StringToken<'tree>> {
        self.data.first_token()
    }
}

impl<'tree, T> Inputs<'tree, T>
where
    T: Node<'tree>,
{
    #[must_use]
    pub(crate) fn value(&self) -> Option<T> {
        self.data.child_node()
    }
}
