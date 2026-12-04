//! Caller-owned span mapping for standalone or embedded syntax parsing.

use hashql_core::span::{SpanId, TextRange};

/// Inserts parsed source ranges into a caller-owned span store.
///
/// Standalone frontends map source byte ranges directly into their own span table. Embedded hosts
/// implement this trait to translate inner byte offsets into outer source ranges and attach
/// enclosing span ancestors.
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
