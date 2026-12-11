use alloc::borrow::Cow;

use hashql_core::span::SpanId;
use hashql_diagnostics::{
    Diagnostic, Label,
    category::{DiagnosticCategory, TerminalDiagnosticCategory},
    diagnostic::Message,
    severity::Critical,
};
use hashql_syntax_core::SpanMapper;
use text_size::TextRange;

use super::{BasinDiagnostic, BasinDiagnosticCategory};
use crate::lexer::{ForbiddenCharClass, LexError};

const EMPTY_QUOTED_IDENT: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "empty-quoted-identifier",
    name: "Empty backtick-quoted identifier",
};

const UNTERMINATED_QUOTED_IDENT: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "unterminated-quoted-identifier",
    name: "Unterminated backtick-quoted identifier",
};

const RESERVED_APOSTROPHE: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "reserved-apostrophe",
    name: "Reserved apostrophe in identifier",
};

const QUOTED_IDENT_WHITESPACE: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "quoted-identifier-whitespace",
    name: "Whitespace in backtick-quoted identifier",
};

const QUOTED_IDENT_FORBIDDEN_CHAR: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "quoted-identifier-forbidden-character",
    name: "Forbidden character in backtick-quoted identifier",
};

const UNRECOGNIZED_CHARACTER: TerminalDiagnosticCategory = TerminalDiagnosticCategory {
    id: "unrecognized-character",
    name: "Unrecognized character",
};

/// Diagnostic subcategory for lexical failures in Basin source text.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub enum LexerDiagnosticCategory {
    /// Empty backtick-quoted identifier (```` `` ````).
    EmptyQuotedIdent,
    /// Backtick-quoted identifier missing its closing `` ` ``.
    UnterminatedQuotedIdent,
    /// Apostrophe (`'`) used in user source, either bare or inside backticks.
    ReservedApostrophe,
    /// Whitespace or Unicode separator character inside a backtick-quoted identifier.
    QuotedIdentWhitespace,
    /// Control, format, private-use, or unassigned scalar value inside a backtick-quoted
    /// identifier.
    QuotedIdentForbiddenChar,
    /// Scalar value that cannot begin any Basin token.
    UnrecognizedCharacter,
}

impl DiagnosticCategory for LexerDiagnosticCategory {
    fn id(&self) -> Cow<'_, str> {
        Cow::Borrowed("lexer")
    }

    fn name(&self) -> Cow<'_, str> {
        Cow::Borrowed("Lexer")
    }

    fn subcategory(&self) -> Option<&dyn DiagnosticCategory> {
        match self {
            Self::EmptyQuotedIdent => Some(&EMPTY_QUOTED_IDENT),
            Self::UnterminatedQuotedIdent => Some(&UNTERMINATED_QUOTED_IDENT),
            Self::ReservedApostrophe => Some(&RESERVED_APOSTROPHE),
            Self::QuotedIdentWhitespace => Some(&QUOTED_IDENT_WHITESPACE),
            Self::QuotedIdentForbiddenChar => Some(&QUOTED_IDENT_FORBIDDEN_CHAR),
            Self::UnrecognizedCharacter => Some(&UNRECOGNIZED_CHARACTER),
        }
    }
}

fn quoted_apostrophe_diagnostic(span: SpanId) -> BasinDiagnostic {
    let mut diagnostic = Diagnostic::new(
        BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::ReservedApostrophe),
        Critical::ERROR,
    )
    .primary(Label::new(
        span,
        "apostrophe `'` is reserved and cannot appear in identifiers",
    ));

    diagnostic.add_message(Message::help(
        "remove `'` from the identifier, or percent-encode it as `%27` in URLs",
    ));
    diagnostic.add_message(Message::note(
        "`'` is reserved exclusively for compiler-internal identifiers and name mangling",
    ));

    diagnostic
}

fn quoted_forbidden_char_diagnostic(span: SpanId, class: ForbiddenCharClass) -> BasinDiagnostic {
    let description = match class {
        ForbiddenCharClass::Control => "control character",
        ForbiddenCharClass::Format => "format or invisible control character",
        ForbiddenCharClass::PrivateUse => "private-use character",
        ForbiddenCharClass::Unassigned => "unassigned Unicode scalar value",
    };

    let mut diagnostic = Diagnostic::new(
        BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentForbiddenChar),
        Critical::ERROR,
    )
    .primary(Label::new(
        span,
        format!("{description} is not allowed inside a backtick-quoted identifier"),
    ));

    diagnostic.add_message(Message::help(
        "remove the forbidden character from the identifier",
    ));

    diagnostic
}

pub(crate) fn lex_error_to_diagnostic(
    mapper: &mut impl SpanMapper,
    token_range: TextRange,
    error: LexError,
) -> BasinDiagnostic {
    match error {
        LexError::EmptyQuotedIdent => {
            let span = mapper.map_range(token_range);
            let mut diagnostic = Diagnostic::new(
                BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::EmptyQuotedIdent),
                Critical::ERROR,
            )
            .primary(Label::new(
                span,
                "backtick-quoted identifier cannot be empty",
            ));

            diagnostic.add_message(Message::help(
                "add at least one valid character between the backticks",
            ));

            diagnostic
        }
        LexError::UnterminatedQuotedIdent => {
            let span = mapper.map_range(token_range);
            let mut diagnostic = Diagnostic::new(
                BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::UnterminatedQuotedIdent),
                Critical::ERROR,
            )
            .primary(Label::new(span, "unterminated backtick-quoted identifier"));

            diagnostic.add_message(Message::help(
                "close the identifier with a matching `` ` ``",
            ));

            diagnostic
        }
        LexError::QuotedIdentApostrophe { offending } => {
            quoted_apostrophe_diagnostic(mapper.map_range(offending))
        }
        LexError::QuotedIdentWhitespace { offending } => {
            let span = mapper.map_range(offending);
            let mut diagnostic = Diagnostic::new(
                BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::QuotedIdentWhitespace),
                Critical::ERROR,
            )
            .primary(Label::new(
                span,
                "whitespace is not allowed inside a backtick-quoted identifier",
            ));

            diagnostic.add_message(Message::help(
                "remove the whitespace from inside the backticks",
            ));

            diagnostic
        }
        LexError::QuotedIdentForbiddenChar { offending, class } => {
            quoted_forbidden_char_diagnostic(mapper.map_range(offending), class)
        }
        LexError::ReservedApostrophe => {
            let span = mapper.map_range(token_range);
            let mut diagnostic = Diagnostic::new(
                BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::ReservedApostrophe),
                Critical::ERROR,
            )
            .primary(Label::new(
                span,
                "apostrophe `'` is reserved for compiler-internal identifiers",
            ));

            diagnostic.add_message(Message::help("remove the `'` character"));

            diagnostic
        }
        LexError::UnrecognizedCharacter => {
            let span = mapper.map_range(token_range);
            let mut diagnostic = Diagnostic::new(
                BasinDiagnosticCategory::Lexer(LexerDiagnosticCategory::UnrecognizedCharacter),
                Critical::ERROR,
            )
            .primary(Label::new(span, "unrecognized character"));

            diagnostic.add_message(Message::help(
                "remove this character, or wrap a custom identifier in backticks",
            ));

            diagnostic
        }
    }
}

pub(crate) fn field_index_overflow(span: SpanId) -> BasinDiagnostic {
    let mut diagnostic =
        Diagnostic::new(BasinDiagnosticCategory::FieldIndexOverflow, Critical::ERROR)
            .primary(Label::new(span, "tuple field index is too large"));

    diagnostic.add_message(Message::help(
        "use a non-negative integer index that fits in `usize`",
    ));

    diagnostic
}
