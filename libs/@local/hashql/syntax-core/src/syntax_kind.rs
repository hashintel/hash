//! Language-independent syntax kind contract backed by Rowan raw tags.

use hashql_core::id::Id;
pub use rowan::SyntaxKind as RawSyntaxKind;

use crate::syntax_kind_set::SyntaxKindSetStorage;

/// Classification of syntax tokens and concrete syntax tree nodes for one frontend language.
///
/// Frontends derive [`Id`] with `#[id(const, display = !)]` on a `#[repr(u8)]` (or `#[repr(u16)]`)
/// unit enum and implement `SyntaxKind` to connect it to [`SyntaxKindSet`](crate::SyntaxKindSet),
/// [`cst`](crate::cst), and [`parser`](crate::parser).
pub const trait SyntaxKind: [const] Id {
    /// Fixed-width unsigned integer backing [`SyntaxKindSet<Self>`](crate::SyntaxKindSet) (`u64`
    /// for up to 64 kinds, `u128` for up to 128).
    type SetStorage: [const] SyntaxKindSetStorage;

    /// Document root node kind.
    const ROOT: Self;

    /// Recovery node kind wrapping malformed or skipped tokens.
    const ERROR: Self;

    /// Lexer error token kind preserved for lossless recovery.
    const INVALID_TOKEN: Self;

    /// Reports whether this token kind is trivia (such as whitespace or comments) skipped by
    /// non-raw lookahead.
    #[must_use]
    fn is_trivia(self) -> bool;

    /// Converts a raw Rowan kind tag into a typed syntax kind.
    ///
    /// # Panics
    ///
    /// Panics if `raw` does not match a defined variant of `Self`.
    #[inline]
    #[must_use]
    fn from_raw(raw: RawSyntaxKind) -> Self {
        Self::from_u32(u32::from(raw.0))
    }

    /// Converts this syntax kind into a raw Rowan kind tag.
    ///
    /// # Panics
    ///
    /// Panics if [`Id::MAX`] exceeds `u16::MAX`.
    #[expect(
        clippy::cast_possible_truncation,
        reason = "assertion guarantees Self::MAX <= u16::MAX"
    )]
    #[inline]
    #[must_use]
    fn into_raw(self) -> RawSyntaxKind {
        assert!(
            Self::MAX.as_u64() <= u64::from(u16::MAX),
            "SyntaxKind variants must fit in rowan::SyntaxKind (u16)"
        );

        RawSyntaxKind(self.as_u64() as u16)
    }
}

#[cfg(test)]
mod tests {
    use hashql_core::id::{Id as _, newtype};

    use super::{RawSyntaxKind, SyntaxKind};

    newtype!(
        #[id(const)]
        struct NarrowKind(u64 is 0..=7)
    );

    const impl SyntaxKind for NarrowKind {
        type SetStorage = u8;

        const ERROR: Self = Self::new(2);
        const INVALID_TOKEN: Self = Self::new(1);
        const ROOT: Self = Self::new(0);

        fn is_trivia(self) -> bool {
            false
        }
    }

    // Upper bound `2^32 + 7` narrows to `7` under `as u32`, distinguishing a wide-domain check
    // from a truncated `u32` check.
    newtype!(
        #[id(const)]
        struct WideKind(u64 is 0..=0x0001_0000_0007)
    );

    const impl SyntaxKind for WideKind {
        type SetStorage = u8;

        const ERROR: Self = Self::new(2);
        const INVALID_TOKEN: Self = Self::new(1);
        const ROOT: Self = Self::new(0);

        fn is_trivia(self) -> bool {
            false
        }
    }

    #[test]
    fn narrow_u64_kind_round_trip() {
        assert_eq!(NarrowKind::MAX.into_raw(), RawSyntaxKind(7));
        assert_eq!(NarrowKind::from_raw(RawSyntaxKind(7)), NarrowKind::MAX);
    }

    #[test]
    #[should_panic(expected = "SyntaxKind variants must fit in rowan::SyntaxKind (u16)")]
    fn wide_u64_kind_into_raw() {
        assert_eq!(WideKind::MAX.as_u32(), 7);
        let _: RawSyntaxKind = WideKind::ROOT.into_raw();
    }
}
