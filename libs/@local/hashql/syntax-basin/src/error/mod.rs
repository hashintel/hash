use alloc::borrow::Cow;

use hashql_core::span::SpanId;
use hashql_diagnostics::{
    Diagnostic,
    category::{DiagnosticCategory, TerminalDiagnosticCategory},
    severity::Critical,
};
use text_size::TextRange;

use crate::{lexer::LexError, syntax_kind::SyntaxKind};

pub(crate) mod lexer;
mod syntax;

pub use self::lexer::LexerDiagnosticCategory;

const EMPTY_INPUT: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "empty-input",
    name: "Empty input",
};

const UNEXPECTED_TOKEN: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "unexpected-token",
    name: "Unexpected token",
};

const UNEXPECTED_EOF: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "unexpected-eof",
    name: "Unexpected end of input",
};

const UNCLOSED_DELIMITER: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "unclosed-delimiter",
    name: "Unclosed delimiter",
};

const EXPECTED_EOF: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "expected-eof",
    name: "Unexpected trailing content",
};

const NESTING_LIMIT: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "nesting-limit",
    name: "Nesting limit exceeded",
};

const EMPTY_GENERICS: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "empty-generics",
    name: "Empty generic argument list",
};

const MIXED_TYPE_OPERATORS: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "mixed-type-operators",
    name: "Mixed union and intersection operators",
};

const DOUBLE_TYPE_OPERATOR: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "double-type-operator",
    name: "Doubled type operator",
};

const FIELD_INDEX_OVERFLOW: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "field-index-overflow",
    name: "Tuple field index out of range",
};

/// Diagnostic category for Basin syntax parsing and lowering failures.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum BasinDiagnosticCategory {
    /// Lexical failure reported by the Basin lexer.
    Lexer(LexerDiagnosticCategory),
    /// Empty or trivia-only input where the grammar requires an identifier, path, type, or
    /// expression.
    EmptyInput,
    /// Syntactically misplaced token.
    UnexpectedToken,
    /// Input ended before completing a construct.
    UnexpectedEof,
    /// Opening delimiter (`(`, `<`, or `[`) missing its matching closer.
    UnclosedDelimiter,
    /// Trailing tokens remaining after a complete root construct.
    ExpectedEof,
    /// Nesting depth exceeded [`ParserOptions::nesting_limit`](crate::ParserOptions::nesting_limit).
    NestingLimit,
    /// Empty generic argument list `<>`.
    EmptyGenerics,
    /// Unparenthesized combination of `|` and `&` in a type expression.
    MixedTypeOperators,
    /// Doubled `||` or `&&` where a type expression expects single `|` or `&`.
    DoubleTypeOperator,
    /// Numeric tuple field selector exceeding `usize::MAX`.
    FieldIndexOverflow,
}

impl DiagnosticCategory for BasinDiagnosticCategory {
    fn id(&self) -> Cow<'_, str> {
        Cow::Borrowed("basin")
    }

    fn name(&self) -> Cow<'_, str> {
        Cow::Borrowed("Basin syntax")
    }

    fn subcategory(&self) -> Option<&dyn DiagnosticCategory> {
        match self {
            Self::Lexer(category) => Some(category),
            Self::EmptyInput => Some(&EMPTY_INPUT),
            Self::UnexpectedToken => Some(&UNEXPECTED_TOKEN),
            Self::UnexpectedEof => Some(&UNEXPECTED_EOF),
            Self::UnclosedDelimiter => Some(&UNCLOSED_DELIMITER),
            Self::ExpectedEof => Some(&EXPECTED_EOF),
            Self::NestingLimit => Some(&NESTING_LIMIT),
            Self::EmptyGenerics => Some(&EMPTY_GENERICS),
            Self::MixedTypeOperators => Some(&MIXED_TYPE_OPERATORS),
            Self::DoubleTypeOperator => Some(&DOUBLE_TYPE_OPERATOR),
            Self::FieldIndexOverflow => Some(&FIELD_INDEX_OVERFLOW),
        }
    }
}

/// Diagnostic produced by Basin parsing or lowering.
pub type BasinDiagnostic<K = Critical> = Diagnostic<BasinDiagnosticCategory, SpanId, K>;

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum ExpectedItem {
    Ident,
    Path,
    Type,
    Expr,
}

impl ExpectedItem {
    pub(super) const fn phrase(self) -> &'static str {
        match self {
            Self::Ident => "an identifier",
            Self::Path => "a path",
            Self::Type => "a type",
            Self::Expr => "an expression",
        }
    }

    pub(super) const fn noun(self) -> &'static str {
        match self {
            Self::Ident => "identifier",
            Self::Path => "path",
            Self::Type => "type",
            Self::Expr => "expression",
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum Delimiter {
    Paren,
    Angle,
    Bracket,
}

impl Delimiter {
    pub(super) const fn close_str(self) -> &'static str {
        match self {
            Self::Paren => ")",
            Self::Angle => ">",
            Self::Bracket => "]",
        }
    }

    pub(super) const fn open_label(self) -> &'static str {
        match self {
            Self::Paren => "unclosed `(` opened here",
            Self::Angle => "unclosed `<` opened here",
            Self::Bracket => "unclosed `[` opened here",
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum TypeOpKind {
    Union,
    Intersection,
}

impl TypeOpKind {
    pub(super) const fn single(self) -> &'static str {
        match self {
            Self::Union => "|",
            Self::Intersection => "&",
        }
    }

    pub(super) const fn doubled(self) -> &'static str {
        match self {
            Self::Union => "||",
            Self::Intersection => "&&",
        }
    }

    pub(super) const fn name(self) -> &'static str {
        match self {
            Self::Union => "union",
            Self::Intersection => "intersection",
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum MissingTypeContext {
    Pipe,
    Amp,
    StructColon,
    ConstraintColon,
}

impl MissingTypeContext {
    pub(super) const fn label(self) -> &'static str {
        match self {
            Self::Pipe => "expected type after `|`",
            Self::Amp => "expected type after `&`",
            Self::StructColon => "expected field type after `:`",
            Self::ConstraintColon => "expected bound type after `:`",
        }
    }
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) enum SyntaxErrorKind {
    Lex(LexError),
    EmptyInput(ExpectedItem),
    UnexpectedToken {
        expected: ExpectedItem,
        found: SyntaxKind,
    },
    UnexpectedTrailingContent(ExpectedItem),
    MissingPathSegment,
    SingleColonInPath,
    EmptyGenerics,
    UnclosedDelimiter {
        open: TextRange,
        delimiter: Delimiter,
    },
    MissingComma {
        delimiter: Delimiter,
    },
    LeadingComma,
    ConsecutiveComma,
    MissingColonInStructField,
    MissingType(MissingTypeContext),
    MixedTypeOperators {
        first_op: TextRange,
        first_kind: TypeOpKind,
        second_kind: TypeOpKind,
    },
    DoubleTypeOperator(TypeOpKind),
    MissingFieldName,
    InvalidFieldSelector {
        found: SyntaxKind,
    },
    EmptyIndex,
    MissingIndexExpr,
    NestingLimit {
        limit: u16,
    },
}

#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub(crate) struct SyntaxError {
    pub range: TextRange,
    pub kind: SyntaxErrorKind,
}

impl SyntaxError {
    #[must_use]
    pub(crate) const fn new(range: TextRange, kind: SyntaxErrorKind) -> Self {
        Self { range, kind }
    }
}
