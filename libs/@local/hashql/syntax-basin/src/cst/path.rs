use hashql_syntax_core::{SyntaxKind as _, cst::NodeOrToken};

use super::{Basin, Node, SyntaxNode, SyntaxNodeData, Type, kind};
use crate::{syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

pub(crate) type IdentNode<'tree> = SyntaxNode<'tree, kind::IdentNode>;
pub(crate) type Path<'tree> = SyntaxNode<'tree, kind::Path>;
pub(crate) type PathSegment<'tree> = SyntaxNode<'tree, kind::PathSegment>;
pub(crate) type GenericArgList<'tree> = SyntaxNode<'tree, kind::GenericArgList>;
pub(crate) type GenericArg<'tree> = SyntaxNode<'tree, kind::GenericArg>;
pub(crate) type GenericConstraint<'tree> = SyntaxNode<'tree, kind::GenericConstraint>;

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum GenericItem<'tree> {
    Argument(GenericArg<'tree>),
    Constraint(GenericConstraint<'tree>),
}

impl<'tree> Node<'tree, Basin> for GenericItem<'tree> {
    const SYNTAX_KINDS: SyntaxKindSet =
        SyntaxKindSet::from_slice(&[SyntaxKind::GenericArg, SyntaxKind::GenericConstraint]);

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "only generic argument and constraint kinds cast to GenericItem"
    )]
    fn cast(syntax: SyntaxNodeData<'tree>) -> Option<Self> {
        match syntax.kind() {
            SyntaxKind::GenericArg => GenericArg::cast(syntax).map(Self::Argument),
            SyntaxKind::GenericConstraint => GenericConstraint::cast(syntax).map(Self::Constraint),
            _ => None,
        }
    }

    fn syntax(self) -> SyntaxNodeData<'tree> {
        match self {
            Self::Argument(node) => node.data(),
            Self::Constraint(node) => node.data(),
        }
    }
}

impl<'tree> Path<'tree> {
    /// Reports whether this path starts with a leading `::` root separator.
    #[must_use]
    pub(crate) fn is_rooted(self) -> bool {
        for child in self.data().children_with_tokens() {
            match child {
                NodeOrToken::Token(token) if token.kind().is_trivia() => {}
                NodeOrToken::Token(token) => return token.kind() == SyntaxKind::ColonColon,
                NodeOrToken::Node(_) => return false,
            }
        }

        false
    }

    pub(crate) fn segments(self) -> impl Iterator<Item = PathSegment<'tree>> + use<'tree> {
        self.data().child_nodes()
    }
}

impl<'tree> PathSegment<'tree> {
    #[must_use]
    pub(crate) fn name(self) -> Option<IdentNode<'tree>> {
        self.data().child_node()
    }

    #[must_use]
    pub(crate) fn generic_args(self) -> Option<GenericArgList<'tree>> {
        self.data().child_node()
    }
}

impl<'tree> GenericArgList<'tree> {
    pub(crate) fn items(self) -> impl Iterator<Item = GenericItem<'tree>> + use<'tree> {
        self.data().child_nodes()
    }
}

impl<'tree> GenericArg<'tree> {
    #[must_use]
    pub(crate) fn r#type(self) -> Option<Type<'tree>> {
        self.data().child_node()
    }
}

impl<'tree> GenericConstraint<'tree> {
    #[must_use]
    pub(crate) fn name(self) -> Option<IdentNode<'tree>> {
        self.data().child_node()
    }

    #[must_use]
    pub(crate) fn bound(self) -> Option<Type<'tree>> {
        self.data().child_node()
    }
}
