//! Language-independent syntax kind contract backed by Rowan raw tags.

use hashql_core::id::Id;
pub use rowan::SyntaxKind as RawSyntaxKind;

use crate::syntax_kind_set::SyntaxKindSetStorage;

/// Classification of syntax tokens and concrete syntax tree nodes for one frontend language.
///
/// Frontends derive [`Id`] with `#[id(const, display = !)]` on a `#[repr(u8)]` (or `#[repr(u16)]`)
/// unit enum and implement `SyntaxKind` to connect it to [`SyntaxKindSet`](crate::SyntaxKindSet),
/// [`cst`](crate::cst), and [`parser`](crate::parser).
pub const trait SyntaxKind: const Id {
    /// Fixed-width unsigned integer backing [`SyntaxKindSet<Self>`](crate::SyntaxKindSet) (`u64`
    /// for up to 64 kinds, `u128` for up to 128).
    type SetStorage: const SyntaxKindSetStorage;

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
    /// Panics at compile time if [`Id::MAX`] exceeds `u16::MAX`.
    #[inline]
    #[must_use]
    fn into_raw(self) -> RawSyntaxKind {
        const {
            assert!(
                Self::MAX.as_u32() <= u16::MAX as u32,
                "SyntaxKind variants must fit in rowan::SyntaxKind (u16)"
            );
        }

        #[expect(
            clippy::cast_possible_truncation,
            reason = "compile-time assertion guarantees Self::MAX <= u16::MAX"
        )]
        RawSyntaxKind(self.as_u32() as u16)
    }
}
