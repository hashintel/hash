//! Standalone byte-range spans and caller-owned span mapping for standalone or embedded parsing.

use hashql_core::span::{SpanAncestors, SpanId, SpanTable, TextRange};

/// Source byte range for standalone syntax parsing.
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

/// Inserts parsed source ranges into a caller-owned span store.
///
/// Standalone callers pass `&mut SpanTable<Span>` directly. Embedded hosts implement this trait to
/// translate inner byte offsets into outer source ranges and attach enclosing span ancestors.
pub trait SpanMapper {
    /// Records `range` (byte offsets into the parsed source) and returns its [`SpanId`].
    fn map_range(&mut self, range: TextRange) -> SpanId;

    /// Returns a [`SpanId`] for a whole-source diagnostic such as empty input or a nesting limit.
    ///
    /// Defaults to forwarding `source_range` to [`SpanMapper::map_range`]. Embedded hosts override
    /// this when an empty or over-nested fragment should point at the enclosing host span.
    fn map_source(&mut self, source_range: TextRange) -> SpanId {
        self.map_range(source_range)
    }
}

impl<T> SpanMapper for &mut T
where
    T: SpanMapper + ?Sized,
{
    fn map_range(&mut self, range: TextRange) -> SpanId {
        T::map_range(self, range)
    }

    fn map_source(&mut self, source_range: TextRange) -> SpanId {
        T::map_source(self, source_range)
    }
}

impl SpanMapper for SpanTable<Span> {
    fn map_range(&mut self, range: TextRange) -> SpanId {
        self.insert(Span::new(range), SpanAncestors::EMPTY)
    }
}
