use super::{Basin, SyntaxToken, TokenKind};
use crate::{syntax_kind::SyntaxKind, syntax_kind_set::SyntaxKindSet};

pub(crate) mod kind {
    use super::{Basin, SyntaxKind, SyntaxKindSet, TokenKind};

    macro_rules! token_kind {
        ($($name:ident => $kind:ident),* $(,)?) => {
            $(
                pub(crate) struct $name(!);

                impl TokenKind<Basin> for $name {
                    const NAME: &'static str = stringify!($name);
                    const SYNTAX_KINDS: SyntaxKindSet = SyntaxKindSet::from_kind(SyntaxKind::$kind);
                }
            )*
        };
    }

    token_kind! {
        QuotedIdent => QuotedIdent,
        Integer => Integer,
    }
}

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
