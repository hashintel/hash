use super::{Basin, IdentNode, Node, Path, SyntaxNode, SyntaxNodeData, kind};
use crate::{syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

pub(crate) type InferType<'tree> = SyntaxNode<'tree, kind::InferType>;
pub(crate) type NeverType<'tree> = SyntaxNode<'tree, kind::NeverType>;
pub(crate) type UnknownType<'tree> = SyntaxNode<'tree, kind::UnknownType>;
pub(crate) type PathType<'tree> = SyntaxNode<'tree, kind::PathType>;
pub(crate) type ParenType<'tree> = SyntaxNode<'tree, kind::ParenType>;
pub(crate) type TupleType<'tree> = SyntaxNode<'tree, kind::TupleType>;
pub(crate) type TupleField<'tree> = SyntaxNode<'tree, kind::TupleField>;
pub(crate) type StructType<'tree> = SyntaxNode<'tree, kind::StructType>;
pub(crate) type StructField<'tree> = SyntaxNode<'tree, kind::StructField>;
pub(crate) type UnionType<'tree> = SyntaxNode<'tree, kind::UnionType>;
pub(crate) type IntersectionType<'tree> = SyntaxNode<'tree, kind::IntersectionType>;

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum Type<'tree> {
    Infer(InferType<'tree>),
    Never(NeverType<'tree>),
    Unknown(UnknownType<'tree>),
    Path(PathType<'tree>),
    Paren(ParenType<'tree>),
    Tuple(TupleType<'tree>),
    Struct(StructType<'tree>),
    Union(UnionType<'tree>),
    Intersection(IntersectionType<'tree>),
}

impl<'tree> Node<'tree, Basin> for Type<'tree> {
    const SYNTAX_KINDS: SyntaxKindSet = SyntaxKindSet::from_slice(&[
        SyntaxKind::InferType,
        SyntaxKind::NeverType,
        SyntaxKind::UnknownType,
        SyntaxKind::PathType,
        SyntaxKind::ParenType,
        SyntaxKind::TupleType,
        SyntaxKind::StructType,
        SyntaxKind::UnionType,
        SyntaxKind::IntersectionType,
    ]);

    #[expect(
        clippy::wildcard_enum_match_arm,
        reason = "only type node kinds cast to Type"
    )]
    fn cast(syntax: SyntaxNodeData<'tree>) -> Option<Self> {
        match syntax.kind() {
            SyntaxKind::InferType => InferType::cast(syntax).map(Self::Infer),
            SyntaxKind::NeverType => NeverType::cast(syntax).map(Self::Never),
            SyntaxKind::UnknownType => UnknownType::cast(syntax).map(Self::Unknown),
            SyntaxKind::PathType => PathType::cast(syntax).map(Self::Path),
            SyntaxKind::ParenType => ParenType::cast(syntax).map(Self::Paren),
            SyntaxKind::TupleType => TupleType::cast(syntax).map(Self::Tuple),
            SyntaxKind::StructType => StructType::cast(syntax).map(Self::Struct),
            SyntaxKind::UnionType => UnionType::cast(syntax).map(Self::Union),
            SyntaxKind::IntersectionType => IntersectionType::cast(syntax).map(Self::Intersection),
            _ => None,
        }
    }

    fn syntax(self) -> SyntaxNodeData<'tree> {
        match self {
            Self::Infer(node) => node.data(),
            Self::Never(node) => node.data(),
            Self::Unknown(node) => node.data(),
            Self::Path(node) => node.data(),
            Self::Paren(node) => node.data(),
            Self::Tuple(node) => node.data(),
            Self::Struct(node) => node.data(),
            Self::Union(node) => node.data(),
            Self::Intersection(node) => node.data(),
        }
    }
}

impl<'tree> PathType<'tree> {
    #[must_use]
    pub(crate) fn path(self) -> Option<Path<'tree>> {
        self.data().child_node()
    }
}

impl<'tree> ParenType<'tree> {
    #[must_use]
    pub(crate) fn inner(self) -> Option<Type<'tree>> {
        self.data().child_node()
    }
}

impl<'tree> TupleType<'tree> {
    pub(crate) fn fields(self) -> impl Iterator<Item = TupleField<'tree>> + use<'tree> {
        self.data().child_nodes()
    }
}

impl<'tree> TupleField<'tree> {
    #[must_use]
    pub(crate) fn r#type(self) -> Option<Type<'tree>> {
        self.data().child_node()
    }
}

impl<'tree> StructType<'tree> {
    pub(crate) fn fields(self) -> impl Iterator<Item = StructField<'tree>> + use<'tree> {
        self.data().child_nodes()
    }
}

impl<'tree> StructField<'tree> {
    #[must_use]
    pub(crate) fn name(self) -> Option<IdentNode<'tree>> {
        self.data().child_node()
    }

    #[must_use]
    pub(crate) fn r#type(self) -> Option<Type<'tree>> {
        self.data().child_node()
    }
}

impl<'tree> UnionType<'tree> {
    pub(crate) fn members(self) -> impl Iterator<Item = Type<'tree>> + use<'tree> {
        self.data().child_nodes()
    }
}

impl<'tree> IntersectionType<'tree> {
    pub(crate) fn members(self) -> impl Iterator<Item = Type<'tree>> + use<'tree> {
        self.data().child_nodes()
    }
}
