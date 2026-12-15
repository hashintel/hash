use hashql_syntax_core::cst::{NodeKind, TokenKind};

use crate::{parser::Basin, syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

pub(crate) struct QuotedIdent(!);

impl TokenKind<Basin> for QuotedIdent {
    const NAME: &'static str = "QuotedIdent";
    const SYNTAX_KINDS: SyntaxKindSet = SyntaxKindSet::from_kind(SyntaxKind::QuotedIdent);
}

pub(crate) struct Integer(!);

impl TokenKind<Basin> for Integer {
    const NAME: &'static str = "Integer";
    const SYNTAX_KINDS: SyntaxKindSet = SyntaxKindSet::from_kind(SyntaxKind::Integer);
}

pub(crate) struct IdentNode(!);

impl NodeKind<Basin> for IdentNode {
    const KIND: SyntaxKind = SyntaxKind::IdentNode;
    const NAME: &'static str = "IdentNode";
}

pub(crate) struct Path(!);

impl NodeKind<Basin> for Path {
    const KIND: SyntaxKind = SyntaxKind::Path;
    const NAME: &'static str = "Path";
}

pub(crate) struct PathSegment(!);

impl NodeKind<Basin> for PathSegment {
    const KIND: SyntaxKind = SyntaxKind::PathSegment;
    const NAME: &'static str = "PathSegment";
}

pub(crate) struct GenericArgList(!);

impl NodeKind<Basin> for GenericArgList {
    const KIND: SyntaxKind = SyntaxKind::GenericArgList;
    const NAME: &'static str = "GenericArgList";
}

pub(crate) struct GenericArg(!);

impl NodeKind<Basin> for GenericArg {
    const KIND: SyntaxKind = SyntaxKind::GenericArg;
    const NAME: &'static str = "GenericArg";
}

pub(crate) struct GenericConstraint(!);

impl NodeKind<Basin> for GenericConstraint {
    const KIND: SyntaxKind = SyntaxKind::GenericConstraint;
    const NAME: &'static str = "GenericConstraint";
}

pub(crate) struct InferType(!);

impl NodeKind<Basin> for InferType {
    const KIND: SyntaxKind = SyntaxKind::InferType;
    const NAME: &'static str = "InferType";
}

pub(crate) struct NeverType(!);

impl NodeKind<Basin> for NeverType {
    const KIND: SyntaxKind = SyntaxKind::NeverType;
    const NAME: &'static str = "NeverType";
}

pub(crate) struct UnknownType(!);

impl NodeKind<Basin> for UnknownType {
    const KIND: SyntaxKind = SyntaxKind::UnknownType;
    const NAME: &'static str = "UnknownType";
}

pub(crate) struct PathType(!);

impl NodeKind<Basin> for PathType {
    const KIND: SyntaxKind = SyntaxKind::PathType;
    const NAME: &'static str = "PathType";
}

pub(crate) struct ParenType(!);

impl NodeKind<Basin> for ParenType {
    const KIND: SyntaxKind = SyntaxKind::ParenType;
    const NAME: &'static str = "ParenType";
}

pub(crate) struct TupleType(!);

impl NodeKind<Basin> for TupleType {
    const KIND: SyntaxKind = SyntaxKind::TupleType;
    const NAME: &'static str = "TupleType";
}

pub(crate) struct TupleField(!);

impl NodeKind<Basin> for TupleField {
    const KIND: SyntaxKind = SyntaxKind::TupleField;
    const NAME: &'static str = "TupleField";
}

pub(crate) struct StructType(!);

impl NodeKind<Basin> for StructType {
    const KIND: SyntaxKind = SyntaxKind::StructType;
    const NAME: &'static str = "StructType";
}

pub(crate) struct StructField(!);

impl NodeKind<Basin> for StructField {
    const KIND: SyntaxKind = SyntaxKind::StructField;
    const NAME: &'static str = "StructField";
}

pub(crate) struct UnionType(!);

impl NodeKind<Basin> for UnionType {
    const KIND: SyntaxKind = SyntaxKind::UnionType;
    const NAME: &'static str = "UnionType";
}

pub(crate) struct IntersectionType(!);

impl NodeKind<Basin> for IntersectionType {
    const KIND: SyntaxKind = SyntaxKind::IntersectionType;
    const NAME: &'static str = "IntersectionType";
}

pub(crate) struct UnderscoreExpr(!);

impl NodeKind<Basin> for UnderscoreExpr {
    const KIND: SyntaxKind = SyntaxKind::UnderscoreExpr;
    const NAME: &'static str = "UnderscoreExpr";
}

pub(crate) struct PathExpr(!);

impl NodeKind<Basin> for PathExpr {
    const KIND: SyntaxKind = SyntaxKind::PathExpr;
    const NAME: &'static str = "PathExpr";
}

pub(crate) struct FieldExpr(!);

impl NodeKind<Basin> for FieldExpr {
    const KIND: SyntaxKind = SyntaxKind::FieldExpr;
    const NAME: &'static str = "FieldExpr";
}

pub(crate) struct IndexExpr(!);

impl NodeKind<Basin> for IndexExpr {
    const KIND: SyntaxKind = SyntaxKind::IndexExpr;
    const NAME: &'static str = "IndexExpr";
}
