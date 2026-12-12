use core::{
    error::Error,
    fmt::{self, Write as _},
    num::NonZero,
};

use crate::store::postgres::query::{PostgresType, Transpile};

/// Error returned when converting `0` into a [`ParameterIndex`].
#[derive(Debug, PartialEq, Eq)]
pub struct ZeroParameterIndexError;

impl fmt::Display for ZeroParameterIndexError {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_str("parameter index must be non-zero (PostgreSQL placeholders start at $1)")
    }
}

impl Error for ZeroParameterIndexError {}

/// A 1-based positional index of a PostgreSQL `$n` query parameter.
#[derive(Debug, Copy, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
#[repr(transparent)]
pub struct ParameterIndex(NonZero<usize>);

impl ParameterIndex {
    /// The maximum value this parameter index can represent (`usize::MAX`).
    pub const MAX: Self = Self(NonZero::<usize>::MAX);
    /// The minimum value this parameter index can represent (`1`, rendering as `$1`).
    pub const MIN: Self = Self(NonZero::<usize>::MIN);

    /// Creates a new parameter index from a 1-based [`usize`].
    #[inline]
    #[must_use]
    pub const fn new(value: usize) -> Option<Self> {
        match NonZero::new(value) {
            Some(index) => Some(Self(index)),
            None => None,
        }
    }

    /// Creates a parameter index from a [`NonZero<usize>`] value.
    #[inline]
    #[must_use]
    pub const fn from_usize(index: NonZero<usize>) -> Self {
        Self(index)
    }

    /// Returns the 1-based index as a [`NonZero<usize>`].
    #[inline]
    #[must_use]
    pub const fn get(self) -> NonZero<usize> {
        self.0
    }

    /// Converts this parameter index to a 1-based [`usize`] value.
    #[inline]
    #[must_use]
    pub const fn as_usize(self) -> usize {
        self.0.get()
    }

    /// Adds `amount` to this parameter index, returning `None` on overflow past [`Self::MAX`].
    #[inline]
    #[must_use]
    pub const fn checked_add(self, amount: usize) -> Option<Self> {
        match self.0.checked_add(amount) {
            Some(index) => Some(Self(index)),
            None => None,
        }
    }

    /// Subtracts `amount`, returning `None` if the result would fall below [`Self::MIN`].
    #[inline]
    #[must_use]
    pub const fn checked_sub(self, amount: usize) -> Option<Self> {
        match self.0.get().checked_sub(amount) {
            Some(value) => Self::new(value),
            None => None,
        }
    }

    /// Adds `amount` to this parameter index.
    ///
    /// # Panics
    ///
    /// Panics if the resulting index exceeds [`Self::MAX`]. Use [`Self::checked_add`] to handle
    /// overflow.
    #[inline]
    #[must_use = "Use `increment_by` to modify the parameter index in place"]
    pub const fn plus(self, amount: usize) -> Self {
        match self.checked_add(amount) {
            Some(index) => index,
            None => panic!("parameter index overflowed `usize::MAX`"),
        }
    }

    /// Subtracts `amount` from this parameter index.
    ///
    /// # Panics
    ///
    /// Panics if the resulting index is less than [`Self::MIN`] (`1`). Use [`Self::checked_sub`] to
    /// handle underflow.
    #[inline]
    #[must_use = "Use `decrement_by` to modify the parameter index in place"]
    pub const fn minus(self, amount: usize) -> Self {
        match self.checked_sub(amount) {
            Some(index) => index,
            None => panic!("parameter index underflowed below `1`"),
        }
    }

    /// Mutably adds `amount` to this parameter index.
    ///
    /// # Panics
    ///
    /// Panics if the resulting index exceeds [`Self::MAX`]. Use [`Self::checked_add`] to handle
    /// overflow.
    #[inline]
    pub const fn increment_by(&mut self, amount: usize) {
        *self = self.plus(amount);
    }

    /// Mutably subtracts `amount` from this parameter index.
    ///
    /// # Panics
    ///
    /// Panics if the resulting index is less than [`Self::MIN`] (`1`). Use [`Self::checked_sub`] to
    /// handle underflow.
    #[inline]
    pub const fn decrement_by(&mut self, amount: usize) {
        *self = self.minus(amount);
    }

    /// Returns the next parameter index in sequence, or `None` if already at [`Self::MAX`].
    #[inline]
    #[must_use]
    pub const fn next(self) -> Option<Self> {
        self.checked_add(1)
    }

    /// Returns the previous parameter index in sequence, or `None` if already at [`Self::MIN`].
    #[inline]
    #[must_use]
    pub const fn prev(self) -> Option<Self> {
        self.checked_sub(1)
    }
}

impl fmt::Display for ParameterIndex {
    fn fmt(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(fmt, "${}", self.0)
    }
}

impl Transpile for ParameterIndex {
    fn transpile(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt::Display::fmt(self, fmt)
    }
}

impl AsRef<NonZero<usize>> for ParameterIndex {
    #[inline]
    fn as_ref(&self) -> &NonZero<usize> {
        &self.0
    }
}

impl AsMut<NonZero<usize>> for ParameterIndex {
    #[inline]
    fn as_mut(&mut self) -> &mut NonZero<usize> {
        &mut self.0
    }
}

impl From<NonZero<usize>> for ParameterIndex {
    #[inline]
    fn from(value: NonZero<usize>) -> Self {
        Self::from_usize(value)
    }
}

impl From<ParameterIndex> for NonZero<usize> {
    #[inline]
    fn from(index: ParameterIndex) -> Self {
        index.0
    }
}

impl From<ParameterIndex> for usize {
    #[inline]
    fn from(index: ParameterIndex) -> Self {
        index.as_usize()
    }
}

impl TryFrom<usize> for ParameterIndex {
    type Error = ZeroParameterIndexError;

    #[inline]
    fn try_from(value: usize) -> Result<Self, Self::Error> {
        Self::new(value).ok_or(ZeroParameterIndexError)
    }
}

/// Query parameter declared with its type (`($<index>::<type>)`).
///
/// Postgres takes the type of a parameter from its first reference in the statement. Printing the
/// cast with every reference declares that type, so the parameter never depends on its context.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub struct Parameter {
    pub index: ParameterIndex,
    pub r#type: PostgresType,
}

impl Transpile for Parameter {
    fn transpile(&self, fmt: &mut fmt::Formatter<'_>) -> fmt::Result {
        fmt.write_char('(')?;
        self.index.transpile(fmt)?;
        fmt.write_str("::")?;
        self.r#type.transpile(fmt)?;
        fmt.write_char(')')
    }
}
