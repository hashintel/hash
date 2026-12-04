use crate::syntax_kind::SyntaxKind;

pub(crate) type SyntaxKindSet = hashql_syntax_core::SyntaxKindSet<SyntaxKind>;

/// Tokens that can compose a contiguous bare symbol run in identifier or path position.
pub(crate) const BARE_SYMBOL_PART: SyntaxKindSet = SyntaxKindSet::from_slice(&[
    SyntaxKind::Symbol,
    SyntaxKind::LAngle,
    SyntaxKind::RAngle,
    SyntaxKind::Pipe,
    SyntaxKind::Amp,
    SyntaxKind::Bang,
    SyntaxKind::Question,
    SyntaxKind::Minus,
    SyntaxKind::Eq,
]);

/// Tokens that begin an unquoted lexical or backtick-escaped identifier.
pub(crate) const IDENT_TOKEN: SyntaxKindSet =
    SyntaxKindSet::from_slice(&[SyntaxKind::Ident, SyntaxKind::QuotedIdent]);

/// Tokens that can start a primary type expression.
pub(crate) const TYPE_STARTER: SyntaxKindSet = SyntaxKindSet::from_slice(&[
    SyntaxKind::Ident,
    SyntaxKind::QuotedIdent,
    SyntaxKind::Underscore,
    SyntaxKind::Bang,
    SyntaxKind::Question,
    SyntaxKind::LParen,
    SyntaxKind::Colon,
    SyntaxKind::ColonColon,
]);

/// Tokens that can start a generic argument or constraint inside `<...>`.
pub(crate) const GENERIC_ARG_STARTER: SyntaxKindSet = TYPE_STARTER;

/// Tokens that separate or close items in a comma-delimited parenthesized list.
pub(crate) const PAREN_ITEM_BOUNDARY: SyntaxKindSet =
    SyntaxKindSet::from_slice(&[SyntaxKind::Comma, SyntaxKind::RParen]);

/// Tokens that separate or close items in a `<...>` generic argument list.
pub(crate) const GENERIC_ITEM_BOUNDARY: SyntaxKindSet =
    SyntaxKindSet::from_slice(&[SyntaxKind::Comma, SyntaxKind::RAngle]);

/// Tokens that start a postfix access on an expression path.
pub(crate) const POSTFIX_STARTER: SyntaxKindSet =
    SyntaxKindSet::from_slice(&[SyntaxKind::Dot, SyntaxKind::LBracket]);
