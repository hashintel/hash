use super::{SyntaxToken, kind};

pub(crate) type QuotedIdentToken<'tree> = SyntaxToken<'tree, kind::QuotedIdent>;
pub(crate) type IntegerToken<'tree> = SyntaxToken<'tree, kind::Integer>;

impl<'tree> QuotedIdentToken<'tree> {
    /// Returns the interior slice between the opening and closing backticks.
    #[expect(
        clippy::string_slice,
        reason = "QuotedIdent tokens always begin and end with ASCII backtick bytes"
    )]
    #[inline]
    #[must_use]
    pub(crate) fn interior(self) -> &'tree str {
        let text = self.data().text();
        &text[1..text.len() - 1]
    }
}
