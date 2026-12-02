use alloc::collections::BTreeMap;
use core::{fmt, ops::Range};

use hashql_ast::node::{expr::Expr, value::Value};
use hashql_core::{
    heap::{Heap, ScopeAllocator},
    span::{SourceTable, SpanId},
    symbol::Symbol,
};
use hashql_diagnostics::{Source, Status, source::SourceId};
use hashql_syntax_jexpr::{
    JsonPointer, JsonPointers, Parser, ParserOptions, Span, error::JExprDiagnosticCategory,
};
use schemars::JsonSchema;
use serde::Serialize;

#[derive(Debug, Copy, Clone, PartialEq, Eq, Serialize, JsonSchema)]
#[serde(rename_all = "lowercase")]
pub(crate) enum ExpressionLocation {
    Query,
    Inputs,
}

impl ExpressionLocation {
    const fn as_str(self) -> &'static str {
        match self {
            Self::Query => "query",
            Self::Inputs => "inputs",
        }
    }
}

impl fmt::Display for ExpressionLocation {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str(self.as_str())
    }
}

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
struct SerializeThroughDisplay<T>(T);

impl<T: fmt::Display> Serialize for SerializeThroughDisplay<T> {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.collect_str(&self.0)
    }
}

/// A range of the text of the query or of its inputs.
#[derive(Debug, Serialize, JsonSchema)]
pub(crate) struct PointerSpan {
    /// The text the span is in: `query`, or `inputs` for the request's input values.
    location: ExpressionLocation,
    /// The byte range of the span in the text of its location.
    range: Range<usize>,
    /// The RFC 6901 JSON Pointer of the innermost value that contains the span.
    ///
    /// This pointer is relative to the query or the inputs object of its location.
    #[schemars(with = "Option<String>")]
    pointer: Option<SerializeThroughDisplay<JsonPointer>>,
}

pub(crate) struct ParsedRequest<'heap> {
    pub query: Status<Expr<'heap>, JExprDiagnosticCategory, SpanId>,
    pub inputs: Status<BTreeMap<Symbol<'heap>, Value<'heap>>, JExprDiagnosticCategory, SpanId>,
}

struct RequestSource {
    source: SourceId,
    location: ExpressionLocation,
    pointers: JsonPointers,
}

/// The sources of a request, with the spans and the JSON pointers the parser records for each.
pub(crate) struct RequestSources<'request> {
    table: SourceTable<'request, Span>,
    origins: [RequestSource; 2],
}

impl<'request> RequestSources<'request> {
    fn parse_source<'heap, T>(
        table: &mut SourceTable<'request, Span>,
        heap: &'heap Heap,
        location: ExpressionLocation,
        text: &'request str,
        parse: impl FnOnce(Parser<'heap, '_>) -> (T, JsonPointers),
    ) -> (T, RequestSource) {
        let spans = table.push(Source::new(text).with_path(location.as_str()));
        let source = spans.source();

        let (parsed, pointers) = parse(Parser::new(heap, spans, ParserOptions::default()));

        (
            parsed,
            RequestSource {
                source,
                location,
                pointers,
            },
        )
    }

    pub(crate) fn parse_in<'heap, 'scratch, S>(
        heap: &'heap Heap,
        query: &'request str,
        inputs: &'request str,
        mut scratch: S,
    ) -> (Self, ParsedRequest<'heap>)
    where
        S: ScopeAllocator<'scratch>,
    {
        let mut table = SourceTable::with_capacity(2);

        // the query is the first source, which is where a synthetic span resolves
        let (query, query_source) = Self::parse_source(
            &mut table,
            heap,
            ExpressionLocation::Query,
            query,
            |mut parser| scratch.scoped(|scope| parser.parse_expr_with_pointers_in(query, &scope)),
        );

        let (inputs, inputs_source) = Self::parse_source(
            &mut table,
            heap,
            ExpressionLocation::Inputs,
            inputs,
            |mut parser| {
                scratch.scoped(|scope| parser.parse_inputs_with_pointers_in(inputs, &scope))
            },
        );

        let sources = Self {
            table,
            origins: [query_source, inputs_source],
        };

        (sources, ParsedRequest { query, inputs })
    }

    pub(crate) const fn table(&self) -> &SourceTable<'request, Span> {
        &self.table
    }

    pub(crate) fn resolve(&self, span: SpanId) -> Option<PointerSpan> {
        let absolute = self.table.absolute(span)?;
        let &RequestSource {
            source,
            location,
            ref pointers,
        } = self.origins.get(absolute.source().value() as usize)?;
        debug_assert_eq!(source, absolute.source());

        let pointer = if span == SpanId::SYNTHETIC {
            None
        } else {
            pointers
                .resolve(absolute.range())
                .map(SerializeThroughDisplay)
        };

        Some(PointerSpan {
            location,
            range: absolute.range().into(),
            pointer,
        })
    }
}

#[cfg(test)]
mod tests {
    use hashql_core::{
        heap::{Heap, Scratch},
        span::SpanId,
    };

    use super::{ExpressionLocation, ParsedRequest, RequestSources};

    #[test]
    fn resolve_synthetic() {
        let heap = Heap::new();
        let mut scratch = Scratch::new();
        let (sources, _) =
            RequestSources::parse_in(&heap, r##"{"#literal": 1}"##, "{}", scratch.as_mut_scope());

        let span = sources
            .resolve(SpanId::SYNTHETIC)
            .expect("the span should resolve");

        assert_eq!(span.location, ExpressionLocation::Query);
        assert_eq!(span.range, 0..0);
        assert_eq!(span.pointer, None);
    }

    #[test]
    fn resolve_inputs_pointer() {
        let heap = Heap::new();
        let mut scratch = Scratch::new();
        let (sources, ParsedRequest { inputs, .. }) = RequestSources::parse_in(
            &heap,
            r##"{"#literal": 1}"##,
            r##"{"a/b": {"#literal": "x"}, "a/b": {"#literal": "y"}}"##,
            scratch.as_mut_scope(),
        );
        let failure = inputs.expect_err("duplicate input keys should fail");

        let span = sources
            .resolve(*failure.primary.labels.primary().span())
            .expect("duplicate key span should resolve");

        assert_eq!(span.location, ExpressionLocation::Inputs);
        assert_eq!(
            span.pointer.as_ref().map(|pointer| pointer.0.as_ref()),
            Some("/a~1b")
        );
    }
}
