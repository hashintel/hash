use alloc::borrow::Cow;

use hashql_core::span::SpanId;
use hashql_diagnostics::{
    Diagnostic, Label, Patch, Suggestions, diagnostic::Message, severity::Critical,
};
use hashql_syntax_core::SpanMapper;
use text_size::TextRange;

use super::{
    BasinDiagnostic, BasinDiagnosticCategory, Delimiter, ExpectedItem, SyntaxError,
    SyntaxErrorKind, TypeOpKind, lexer,
};
use crate::syntax_kind::SyntaxKind;

fn unclosed_delimiter_diagnostic(
    span: SpanId,
    insert_span: SpanId,
    open_span: SpanId,
    delimiter: Delimiter,
) -> BasinDiagnostic {
    let close = delimiter.close_str();
    let mut diagnostic =
        Diagnostic::new(BasinDiagnosticCategory::UnclosedDelimiter, Critical::ERROR)
            .primary(Label::new(span, format!("expected `{close}`")));
    diagnostic.add_label(Label::new(open_span, delimiter.open_label()));
    let suggestion = Suggestions::patch(Patch::new(insert_span, close));
    diagnostic.add_message(Message::help(format!("insert `{close}`")).with_suggestions(suggestion));
    diagnostic
}

fn mixed_type_operators_diagnostic(
    span: SpanId,
    first_span: SpanId,
    first_kind: TypeOpKind,
    second_kind: TypeOpKind,
) -> BasinDiagnostic {
    let mut diagnostic =
        Diagnostic::new(BasinDiagnosticCategory::MixedTypeOperators, Critical::ERROR).primary(
            Label::new(
                span,
                format!(
                    "cannot mix `{}` ({}) and `{}` ({}) without parentheses",
                    first_kind.single(),
                    first_kind.name(),
                    second_kind.single(),
                    second_kind.name(),
                ),
            ),
        );

    diagnostic.add_label(Label::new(
        first_span,
        format!("first `{}` operator here", first_kind.single()),
    ));
    diagnostic.add_message(Message::help(
        "group union and intersection types with parentheses, for example `(A | B) & C` or `A | \
         (B & C)`",
    ));

    diagnostic
}

fn double_type_operator_diagnostic(span: SpanId, kind: TypeOpKind) -> BasinDiagnostic {
    let mut diagnostic =
        Diagnostic::new(BasinDiagnosticCategory::DoubleTypeOperator, Critical::ERROR).primary(
            Label::new(
                span,
                format!(
                    "use `{}` for {} types, not `{}`",
                    kind.single(),
                    kind.name(),
                    kind.doubled(),
                ),
            ),
        );

    let suggestion = Suggestions::patch(Patch::new(span, kind.single()));
    diagnostic.add_message(
        Message::help(format!(
            "replace `{}` with `{}`",
            kind.doubled(),
            kind.single()
        ))
        .with_suggestions(suggestion),
    );

    diagnostic
}

fn simple_error_with_help(
    category: BasinDiagnosticCategory,
    span: SpanId,
    label: impl Into<Cow<'static, str>>,
    help: impl Into<Cow<'static, str>>,
) -> BasinDiagnostic {
    let mut diagnostic =
        Diagnostic::new(category, Critical::ERROR).primary(Label::new(span, label));

    diagnostic.add_message(Message::help(help));

    diagnostic
}

fn patch_error_with_help(
    category: BasinDiagnosticCategory,
    span: SpanId,
    label: &'static str,
    help: &'static str,
    replacement: &'static str,
) -> BasinDiagnostic {
    let mut diagnostic =
        Diagnostic::new(category, Critical::ERROR).primary(Label::new(span, label));

    let suggestion = Suggestions::patch(Patch::new(span, replacement));
    diagnostic.add_message(Message::help(help).with_suggestions(suggestion));

    diagnostic
}

fn syntax_structure_diagnostic(
    range: TextRange,
    kind: SyntaxErrorKind,
    mapper: &mut impl SpanMapper,
) -> Option<BasinDiagnostic> {
    let diagnostic = match kind {
        SyntaxErrorKind::MissingPathSegment => simple_error_with_help(
            BasinDiagnosticCategory::UnexpectedEof,
            mapper.map_range(range),
            "expected path segment after `::`",
            "add an identifier after `::`, or remove the trailing `::`",
        ),
        SyntaxErrorKind::SingleColonInPath => patch_error_with_help(
            BasinDiagnosticCategory::UnexpectedToken,
            mapper.map_range(range),
            "expected `::` between path segments, found `:`",
            "replace `:` with `::`",
            "::",
        ),
        SyntaxErrorKind::EmptyGenerics => simple_error_with_help(
            BasinDiagnosticCategory::EmptyGenerics,
            mapper.map_range(range),
            "generic argument list cannot be empty",
            "provide at least one type argument inside `<...>`, or remove `<>`",
        ),
        SyntaxErrorKind::UnclosedDelimiter { open, delimiter } => {
            let span = mapper.map_range(range);
            let insert_span = if range.is_empty() {
                span
            } else {
                mapper.map_range(TextRange::empty(range.start()))
            };

            let open_span = mapper.map_range(open);
            unclosed_delimiter_diagnostic(span, insert_span, open_span, delimiter)
        }
        SyntaxErrorKind::MissingComma { delimiter } => {
            let close = delimiter.close_str();
            simple_error_with_help(
                BasinDiagnosticCategory::UnexpectedToken,
                mapper.map_range(range),
                format!("expected `,` or `{close}` before this token"),
                format!("separate items with `,` or close with `{close}`"),
            )
        }
        SyntaxErrorKind::LeadingComma => patch_error_with_help(
            BasinDiagnosticCategory::UnexpectedToken,
            mapper.map_range(range),
            "unexpected leading `,`",
            "remove the leading `,`",
            "",
        ),
        SyntaxErrorKind::ConsecutiveComma => patch_error_with_help(
            BasinDiagnosticCategory::UnexpectedToken,
            mapper.map_range(range),
            "unexpected extra `,`",
            "remove the extra `,`",
            "",
        ),
        SyntaxErrorKind::MissingColonInStructField => simple_error_with_help(
            BasinDiagnosticCategory::UnexpectedToken,
            mapper.map_range(range),
            "expected `:` between struct field name and type",
            "write struct fields as `name: Type`",
        ),
        SyntaxErrorKind::MissingType(context) => {
            Diagnostic::new(BasinDiagnosticCategory::UnexpectedEof, Critical::ERROR)
                .primary(Label::new(mapper.map_range(range), context.label()))
        }
        SyntaxErrorKind::MixedTypeOperators {
            first_op,
            first_kind,
            second_kind,
        } => {
            let span = mapper.map_range(range);
            let first_span = mapper.map_range(first_op);
            mixed_type_operators_diagnostic(span, first_span, first_kind, second_kind)
        }
        SyntaxErrorKind::DoubleTypeOperator(kind) => {
            double_type_operator_diagnostic(mapper.map_range(range), kind)
        }
        SyntaxErrorKind::Lex(_)
        | SyntaxErrorKind::EmptyInput(_)
        | SyntaxErrorKind::UnexpectedToken { .. }
        | SyntaxErrorKind::UnexpectedTrailingContent(_)
        | SyntaxErrorKind::MissingFieldName
        | SyntaxErrorKind::InvalidFieldSelector { .. }
        | SyntaxErrorKind::EmptyIndex
        | SyntaxErrorKind::MissingIndexExpr
        | SyntaxErrorKind::NestingLimit { .. } => return None,
    };
    Some(diagnostic)
}

impl SyntaxError {
    pub(crate) fn to_diagnostic(
        self,
        mapper: &mut impl SpanMapper,
        source_range: TextRange,
    ) -> BasinDiagnostic {
        if let Some(diagnostic) = syntax_structure_diagnostic(self.range, self.kind, mapper) {
            return diagnostic;
        }

        match self.kind {
            SyntaxErrorKind::Lex(error) => {
                lexer::lex_error_to_diagnostic(mapper, self.range, error)
            }
            SyntaxErrorKind::EmptyInput(expected) => simple_error_with_help(
                BasinDiagnosticCategory::EmptyInput,
                mapper.map_source(source_range),
                format!("expected {}, found empty input", expected.phrase()),
                format!("provide {} here", expected.phrase()),
            ),
            SyntaxErrorKind::UnexpectedToken { expected, found } => {
                let span = mapper.map_range(self.range);
                let mut diagnostic =
                    Diagnostic::new(BasinDiagnosticCategory::UnexpectedToken, Critical::ERROR)
                        .primary(Label::new(
                            span,
                            format!("expected {}, found {found}", expected.phrase()),
                        ));

                if expected == ExpectedItem::Ident && found == SyntaxKind::Underscore {
                    diagnostic.add_message(Message::note(
                        "`_` is reserved as a wildcard and cannot be used as an identifier",
                    ));
                }

                diagnostic
            }
            SyntaxErrorKind::UnexpectedTrailingContent(expected) => simple_error_with_help(
                BasinDiagnosticCategory::ExpectedEof,
                mapper.map_range(self.range),
                format!("unexpected trailing content after {}", expected.noun()),
                "remove the trailing tokens",
            ),
            SyntaxErrorKind::MissingFieldName => simple_error_with_help(
                BasinDiagnosticCategory::UnexpectedEof,
                mapper.map_range(self.range),
                "expected field name or tuple index after `.`",
                "add a field identifier or non-negative integer after `.`",
            ),
            SyntaxErrorKind::InvalidFieldSelector { found } => simple_error_with_help(
                BasinDiagnosticCategory::UnexpectedToken,
                mapper.map_range(self.range),
                format!("expected field name or tuple index after `.`, found {found}"),
                "use an identifier, a non-negative integer, or a backtick-quoted identifier",
            ),
            SyntaxErrorKind::EmptyIndex => simple_error_with_help(
                BasinDiagnosticCategory::UnexpectedToken,
                mapper.map_range(self.range),
                "index expression cannot be empty",
                "provide an integer index or path expression inside `[...]`",
            ),
            SyntaxErrorKind::MissingIndexExpr => simple_error_with_help(
                BasinDiagnosticCategory::UnexpectedEof,
                mapper.map_range(self.range),
                "expected index expression after `[`",
                "provide an integer index or path expression and close with `]`",
            ),
            SyntaxErrorKind::NestingLimit { limit } => {
                let span = mapper.map_source(source_range);
                let mut diagnostic =
                    Diagnostic::new(BasinDiagnosticCategory::NestingLimit, Critical::ERROR)
                        .primary(Label::new(
                            span,
                            format!("nested more than {limit} levels deep"),
                        ));

                diagnostic.add_message(Message::note(format!(
                    "Basin expressions and types nest at most {limit} levels deep"
                )));

                diagnostic
            }
            SyntaxErrorKind::MissingPathSegment
            | SyntaxErrorKind::SingleColonInPath
            | SyntaxErrorKind::EmptyGenerics
            | SyntaxErrorKind::UnclosedDelimiter { .. }
            | SyntaxErrorKind::MissingComma { .. }
            | SyntaxErrorKind::LeadingComma
            | SyntaxErrorKind::ConsecutiveComma
            | SyntaxErrorKind::MissingColonInStructField
            | SyntaxErrorKind::MissingType(_)
            | SyntaxErrorKind::MixedTypeOperators { .. }
            | SyntaxErrorKind::DoubleTypeOperator(_) => {
                unreachable!("handled by syntax_structure_diagnostic")
            }
        }
    }
}
