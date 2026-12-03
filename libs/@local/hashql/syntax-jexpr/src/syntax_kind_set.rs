pub(crate) use hashql_syntax_core::Conjunction;

use crate::syntax_kind::SyntaxKind;

pub(crate) type SyntaxKindSet = hashql_syntax_core::SyntaxKindSet<SyntaxKind>;

pub(crate) const CLOSING_DELIMITER: SyntaxKindSet =
    SyntaxKindSet::from_slice(&[SyntaxKind::RBracket, SyntaxKind::RBrace]);

/// All non-trivia syntactic JSON tokens.
pub(crate) const COMPLETE: SyntaxKindSet = SyntaxKindSet::from_slice(&[
    SyntaxKind::String,
    SyntaxKind::Number,
    SyntaxKind::True,
    SyntaxKind::False,
    SyntaxKind::Null,
    SyntaxKind::Comma,
    SyntaxKind::Colon,
    SyntaxKind::LBrace,
    SyntaxKind::RBrace,
    SyntaxKind::LBracket,
    SyntaxKind::RBracket,
]);

pub(crate) const ITEM_BOUNDARY: SyntaxKindSet = SyntaxKindSet::from_union(&[
    CLOSING_DELIMITER,
    SyntaxKindSet::from_kind(SyntaxKind::Comma),
]);

pub(crate) const OPENING_DELIMITER: SyntaxKindSet =
    SyntaxKindSet::from_slice(&[SyntaxKind::LBracket, SyntaxKind::LBrace]);

pub(crate) const VALUE: SyntaxKindSet = SyntaxKindSet::from_slice(&[
    SyntaxKind::String,
    SyntaxKind::Number,
    SyntaxKind::True,
    SyntaxKind::False,
    SyntaxKind::Null,
]);

#[must_use]
pub(crate) const fn is_complete(set: SyntaxKindSet) -> bool {
    set.equals(COMPLETE)
}

#[must_use]
pub(crate) const fn contains_closing_delimiter(set: SyntaxKindSet) -> bool {
    set.contains_any(CLOSING_DELIMITER)
}

#[must_use]
pub(crate) const fn contains_value(set: SyntaxKindSet) -> bool {
    set.contains_any(VALUE)
}

#[cfg(test)]
mod tests {
    use super::{COMPLETE, Conjunction, SyntaxKind, SyntaxKindSet};

    #[test]
    fn empty_set_display() {
        let set = SyntaxKindSet::from_slice(&[]);
        assert_eq!(set.display(None).to_string(), "none");
        assert_eq!(set.display(Some(Conjunction::Or)).to_string(), "none");
    }

    #[test]
    fn singleton_set_display() {
        let set = SyntaxKindSet::from_slice(&[SyntaxKind::String]);
        assert_eq!(set.display(None).to_string(), "string");
        assert_eq!(set.display(Some(Conjunction::Or)).to_string(), "string");
    }

    #[test]
    fn pair_set_display() {
        let set = SyntaxKindSet::from_slice(&[SyntaxKind::String, SyntaxKind::Number]);
        assert_eq!(set.display(None).to_string(), "string, number");
        assert_eq!(
            set.display(Some(Conjunction::Or)).to_string(),
            "string or number"
        );
    }

    #[test]
    fn complete_set_display() {
        let display = COMPLETE.display(Some(Conjunction::Or)).to_string();
        assert_eq!(
            display,
            "string, number, `true`, `false`, `null`, `,`, `:`, `{`, `}`, `[`, or `]`"
        );
    }
}
