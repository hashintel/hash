use hashql_core::span::{SpanAncestors, SpanId, SpanTable};
use hashql_syntax_core::SpanMapper;
use text_size::TextRange;

/// Source byte range for standalone Basin syntax parsing.
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct Span {
    /// Byte offset interval into the parsed source string.
    pub range: TextRange,
}

impl Span {
    /// Creates a span covering `range`.
    #[must_use]
    pub const fn new(range: TextRange) -> Self {
        Self { range }
    }
}

impl hashql_core::span::Span for Span {
    fn range(&self) -> TextRange {
        self.range
    }
}

/// [`SpanMapper`] adapter that inserts standalone [`Span`] records into a [`SpanTable`].
pub struct SpanTableMapper<'span>(&'span mut SpanTable<Span>);

impl<'span> SpanTableMapper<'span> {
    /// Wraps `table` so the mapper inserts parsed byte ranges directly with empty ancestors.
    #[must_use]
    pub const fn new(table: &'span mut SpanTable<Span>) -> Self {
        Self(table)
    }
}

impl SpanMapper for SpanTableMapper<'_> {
    fn map_range(&mut self, range: TextRange) -> SpanId {
        self.0.insert(Span::new(range), SpanAncestors::EMPTY)
    }
}
