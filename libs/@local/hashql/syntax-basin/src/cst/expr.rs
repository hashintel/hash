use super::{Basin, IdentNode, IntegerToken, Node, Path, SyntaxNode, SyntaxNodeData, kind};
use crate::{syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

pub(crate) type UnderscoreExpr<'tree> = SyntaxNode<'tree, kind::UnderscoreExpr>;
pub(crate) type PathExpr<'tree> = SyntaxNode<'tree, kind::PathExpr>;
pub(crate) type FieldExpr<'tree> = SyntaxNode<'tree, kind::FieldExpr>;
pub(crate) type IndexExpr<'tree> = SyntaxNode<'tree, kind::IndexExpr>;

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum Expr<'tree> {
    Underscore(UnderscoreExpr<'tree>),
    Path(PathExpr<'tree>),
    Field(FieldExpr<'tree>),
    Index(IndexExpr<'tree>),
}

impl<'tree> Node<'tree, Basin> for Expr<'tree> {
    const SYNTAX_KINDS: SyntaxKindSet = SyntaxKindSet::from_slice(&[
        SyntaxKind::UnderscoreExpr,
        SyntaxKind::PathExpr,
        SyntaxKind::FieldExpr,
        SyntaxKind::IndexExpr,
    ]);

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "only expression node kinds cast to Expr"
    )]
    fn cast(syntax: SyntaxNodeData<'tree>) -> Option<Self> {
        match syntax.kind() {
            SyntaxKind::UnderscoreExpr => UnderscoreExpr::cast(syntax).map(Self::Underscore),
            SyntaxKind::PathExpr => PathExpr::cast(syntax).map(Self::Path),
            SyntaxKind::FieldExpr => FieldExpr::cast(syntax).map(Self::Field),
            SyntaxKind::IndexExpr => IndexExpr::cast(syntax).map(Self::Index),
            _ => None,
        }
    }

    fn syntax(self) -> SyntaxNodeData<'tree> {
        match self {
            Self::Underscore(node) => node.data(),
            Self::Path(node) => node.data(),
            Self::Field(node) => node.data(),
            Self::Index(node) => node.data(),
        }
    }
}

impl<'tree> PathExpr<'tree> {
    #[must_use]
    pub(crate) fn path(self) -> Option<Path<'tree>> {
        self.data().child_node()
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum FieldSelector<'tree> {
    Named(IdentNode<'tree>),
    Index(IntegerToken<'tree>),
}

impl<'tree> FieldExpr<'tree> {
    #[must_use]
    pub(crate) fn receiver(self) -> Option<Expr<'tree>> {
        self.data().child_node()
    }

    #[must_use]
    pub(crate) fn selector(self) -> Option<FieldSelector<'tree>> {
        if let Some(name) = self.data().child_node::<IdentNode<'tree>>() {
            return Some(FieldSelector::Named(name));
        }
        self.data()
            .first_token::<IntegerToken<'tree>>()
            .map(FieldSelector::Index)
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum IndexKey<'tree> {
    Literal(IntegerToken<'tree>),
    Expr(Expr<'tree>),
}

impl<'tree> IndexExpr<'tree> {
    #[must_use]
    pub(crate) fn receiver(self) -> Option<Expr<'tree>> {
        self.data().child_node()
    }

    #[must_use]
    pub(crate) fn key(self) -> Option<IndexKey<'tree>> {
        if let Some(literal) = self.data().first_token::<IntegerToken<'tree>>() {
            return Some(IndexKey::Literal(literal));
        }
        self.data()
            .child_nodes::<Expr<'tree>>()
            .nth(1)
            .map(IndexKey::Expr)
    }
}
