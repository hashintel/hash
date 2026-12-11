use core::fmt::{self, Display};

use crate::lexer::{
    finish_ascii_ident, finish_non_slash_symbol, finish_slash_symbol, lex_colon, lex_line_comment,
    lex_non_ascii, lex_quoted_ident, lex_underscore,
};

#[derive(Debug, Copy, Clone, hashql_core::id::Id, logos::Logos)]
#[id(const, display = !)]
#[repr(u8)]
pub(crate) enum SyntaxKind {
    // Tokens
    #[regex(r"[A-Za-z][A-Za-z0-9_]*", finish_ascii_ident)]
    #[regex(r"_[A-Za-z0-9_]+", finish_ascii_ident)]
    #[regex(r"[^\x00-\x7F]", lex_non_ascii)]
    Ident,
    #[token("`", lex_quoted_ident)]
    QuotedIdent,
    #[token("_", lex_underscore)]
    Underscore,
    #[regex(r"[0-9]+")]
    Integer,
    #[regex(r"[#$%*+@\\^~]+", finish_non_slash_symbol)]
    #[token("/", finish_slash_symbol)]
    Symbol,
    #[token("(")]
    LParen,
    #[token(")")]
    RParen,
    #[token("[")]
    LBracket,
    #[token("]")]
    RBracket,
    #[token("{")]
    LBrace,
    #[token("}")]
    RBrace,
    #[token(",")]
    Comma,
    #[token(":", lex_colon)]
    Colon,
    ColonColon,
    #[token(";")]
    Semicolon,
    #[token(".")]
    Dot,
    #[token("<")]
    LAngle,
    #[token(">")]
    RAngle,
    #[token("|")]
    Pipe,
    #[token("&")]
    Amp,
    #[token("!")]
    Bang,
    #[token("?")]
    Question,
    #[token("-")]
    Minus,
    #[token("=")]
    Eq,

    // Trivia tokens
    #[regex(r"[ \t\r\n]+")]
    Whitespace,
    #[token("//", lex_line_comment)]
    LineComment,

    // Malformed or unrecognized token preserved for lossless recovery
    #[token("'")]
    InvalidToken,

    // Document root
    Root,

    // Identifier and path nodes
    IdentNode,
    Path,
    PathSegment,
    GenericArgList,
    GenericArg,
    GenericConstraint,

    // Type nodes
    InferType,
    NeverType,
    UnknownType,
    PathType,
    ParenType,
    TupleType,
    TupleField,
    StructType,
    StructField,
    UnionType,
    IntersectionType,

    // Expression nodes
    UnderscoreExpr,
    PathExpr,
    FieldExpr,
    IndexExpr,

    // Error recovery node
    Error,
}

const impl hashql_syntax_core::SyntaxKind for SyntaxKind {
    type SetStorage = u64;

    const ERROR: Self = Self::Error;
    const INVALID_TOKEN: Self = Self::InvalidToken;
    const ROOT: Self = Self::Root;

    #[inline]
    fn is_trivia(self) -> bool {
        matches!(self, Self::Whitespace | Self::LineComment)
    }
}

impl Display for SyntaxKind {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str(match self {
            Self::Ident | Self::IdentNode => "identifier",
            Self::QuotedIdent => "backtick-quoted identifier",
            Self::Underscore => "`_`",
            Self::Integer => "integer",
            Self::Symbol => "symbol",
            Self::LParen => "`(`",
            Self::RParen => "`)`",
            Self::LBracket => "`[`",
            Self::RBracket => "`]`",
            Self::LBrace => "`{`",
            Self::RBrace => "`}`",
            Self::Comma => "`,`",
            Self::Colon => "`:`",
            Self::ColonColon => "`::`",
            Self::Semicolon => "`;`",
            Self::Dot => "`.`",
            Self::LAngle => "`<`",
            Self::RAngle => "`>`",
            Self::Pipe => "`|`",
            Self::Amp => "`&`",
            Self::Bang => "`!`",
            Self::Question => "`?`",
            Self::Minus => "`-`",
            Self::Eq => "`=`",
            Self::Whitespace => "whitespace",
            Self::LineComment => "line comment",
            Self::InvalidToken => "invalid token",
            Self::Root => "root",
            Self::Path => "path",
            Self::PathSegment => "path segment",
            Self::GenericArgList => "generic argument list",
            Self::GenericArg => "generic argument",
            Self::GenericConstraint => "generic constraint",
            Self::InferType => "inferred type",
            Self::NeverType => "never type",
            Self::UnknownType => "unknown type",
            Self::PathType => "type path",
            Self::ParenType => "parenthesized type",
            Self::TupleType => "tuple type",
            Self::TupleField => "tuple field",
            Self::StructType => "struct type",
            Self::StructField => "struct field",
            Self::UnionType => "union type",
            Self::IntersectionType => "intersection type",
            Self::UnderscoreExpr => "underscore expression",
            Self::PathExpr => "path expression",
            Self::FieldExpr => "field access",
            Self::IndexExpr => "index access",
            Self::Error => "error",
        })
    }
}
