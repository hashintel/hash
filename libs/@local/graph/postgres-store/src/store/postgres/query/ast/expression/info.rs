use crate::store::postgres::query::{Nullability, PostgresType};

// branch free version lowers to vectorized SIMD comparisons here
const fn is_uuid(bytes: &[u8]) -> bool {
    let bytes: &[u8; 36] = match bytes.as_array() {
        Some(bytes) => bytes,
        None => return false,
    };

    let mut ok = true;
    let mut index = 0;

    while index < 36 {
        let char = bytes[index];
        let hex = (char.wrapping_sub(b'0') < 10) | (char.wrapping_sub(b'a') < 6);

        ok &= if matches!(index, 8 | 13 | 18 | 23) {
            char == b'-'
        } else {
            hex
        };

        index += 1;
    }

    ok
}

/// A format that a text value is known to have.
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum TextFormat {
    /// A UUID the way Postgres prints one.
    ///
    /// The value has 32 lowercase hexadecimal digits in groups of 8, 4, 4, 4 and 12, separated by
    /// hyphens. A `uuid` cast to `text` has this format, and a cast of such text to `uuid` cannot
    /// fail.
    Uuid,
}

impl TextFormat {
    /// Returns the format that `value` has.
    ///
    /// # Example
    ///
    /// ```rust
    /// use hash_graph_postgres_store::store::postgres::query::TextFormat;
    ///
    /// assert_eq!(
    ///     TextFormat::classify("550e8400-e29b-41d4-a716-446655440000"),
    ///     Some(TextFormat::Uuid)
    /// );
    /// assert_eq!(
    ///     TextFormat::classify("550E8400-E29B-41D4-A716-446655440000"),
    ///     None
    /// );
    /// assert_eq!(
    ///     TextFormat::classify("550e8400e29b41d4a716446655440000"),
    ///     None
    /// );
    /// ```
    #[must_use]
    pub const fn classify(value: &str) -> Option<Self> {
        let bytes = value.as_bytes();

        if is_uuid(bytes) {
            return Some(Self::Uuid);
        }

        None
    }
}

/// The type an [`Expression`] evaluates to.
///
/// A [`PostgresType`] is what a cast or a column definition can spell.
/// [`Unknown`](Self::Unknown), the format of [`Text`](Self::Text) and [`Row`](Self::Row) have no
/// such spelling. Every other variant corresponds to the [`PostgresType`] variant of the same
/// name.
///
/// [`Expression`]: super::Expression
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExpressionType {
    /// A type that nobody stated and that the expression's operands do not determine.
    Unknown,
    Array(Box<Self>),
    Bool,
    Int4,
    Int8,
    Float8,
    Numeric,
    Text {
        /// The format every value of the expression has, if one is known.
        format: Option<TextFormat>,
    },
    Uuid,
    TimestampTz,
    TstzRange,
    JsonB,
    JsonPath,
    Vector {
        dimensions: Option<usize>,
    },
    Bit,
    EntityEdgeKind,
    EdgeDirection,
    PrincipalType,
    PolicyEffect,
    Continuation,
    /// An anonymous row with the types of its fields in order.
    Row(Box<[Self]>),
}

impl ExpressionType {
    /// Text without a known format.
    pub const TEXT: Self = Self::Text { format: None };

    /// Wraps `element` in [`Self::Array`], flattening nested array types.
    ///
    /// Postgres array types do not encode dimensionality (`int4[][]` is identical to `int4[]`).
    /// Passing an existing [`Self::Array`] returns it unchanged.
    #[inline]
    #[must_use]
    pub fn array(element: Self) -> Self {
        if matches!(element, Self::Array(_)) {
            element
        } else {
            Self::Array(Box::new(element))
        }
    }

    /// Returns `true` for `int4` and `int8`.
    #[inline]
    #[must_use]
    pub const fn is_integer(&self) -> bool {
        matches!(self, Self::Int4 | Self::Int8)
    }

    /// Returns `true` for `int4`, `int8`, `float8` and `numeric`.
    #[inline]
    #[must_use]
    pub const fn is_numeric(&self) -> bool {
        matches!(self, Self::Int4 | Self::Int8 | Self::Float8 | Self::Numeric)
    }

    /// Returns `true` for a type whose values contain other values: a row, a `continuation` or an
    /// array.
    ///
    /// A comparison of two such values that are not `NULL` can still evaluate to `NULL`, because
    /// it compares the contained values.
    #[inline]
    #[must_use]
    pub const fn is_composite(&self) -> bool {
        matches!(self, Self::Row(_) | Self::Continuation | Self::Array(_))
    }

    /// Returns the least upper bound of `self` and `other`.
    ///
    /// Matches the common type Postgres chooses for `CASE` branches or arithmetic operands. Types
    /// form a join-semilattice with [`Self::Unknown`] at the top: formatted text sits below
    /// unformatted text, and numeric types ascend `int4 < int8 < numeric < float8`. Any other pair
    /// of distinct types joins to [`Self::Unknown`].
    #[inline]
    #[must_use]
    pub fn join(&self, other: &Self) -> Self {
        if self == other {
            return self.clone();
        }

        match (self, other) {
            (Self::Text { format: _ }, Self::Text { format: _ }) => {
                // `self == other` just proved that the formats are different, therefore we must
                // unset it.
                Self::Text { format: None }
            }
            // numeric types widen rightward in this order: int4 -> int8 -> numeric -> float8.
            // - https://www.postgresql.org/docs/current/typeconv-union-case.html
            (Self::Float8, numeric) | (numeric, Self::Float8) if numeric.is_numeric() => {
                Self::Float8
            }
            (Self::Numeric, numeric) | (numeric, Self::Numeric) if numeric.is_numeric() => {
                Self::Numeric
            }
            (Self::Int8, numeric) | (numeric, Self::Int8) if numeric.is_numeric() => Self::Int8,
            _ => Self::Unknown,
        }
    }

    /// Returns the corresponding [`PostgresType`], discarding any [`TextFormat`].
    ///
    /// Returns `None` for [`Self::Unknown`], [`Self::Row`], and arrays whose element type has no
    /// [`PostgresType`].
    #[inline]
    #[must_use]
    pub fn to_postgres_type(&self) -> Option<PostgresType> {
        Some(match *self {
            Self::Unknown | Self::Row(_) => return None,
            Self::Array(ref element) => PostgresType::Array(Box::new(element.to_postgres_type()?)),
            Self::Bool => PostgresType::Bool,
            Self::Int4 => PostgresType::Int4,
            Self::Int8 => PostgresType::Int8,
            Self::Float8 => PostgresType::Float8,
            Self::Numeric => PostgresType::Numeric,
            Self::Text { .. } => PostgresType::Text,
            Self::Uuid => PostgresType::Uuid,
            Self::TimestampTz => PostgresType::TimestampTz,
            Self::TstzRange => PostgresType::TstzRange,
            Self::JsonB => PostgresType::JsonB,
            Self::JsonPath => PostgresType::JsonPath,
            Self::Vector { dimensions } => PostgresType::Vector { dimensions },
            Self::Bit => PostgresType::Bit,
            Self::EntityEdgeKind => PostgresType::EntityEdgeKind,
            Self::EdgeDirection => PostgresType::EdgeDirection,
            Self::PrincipalType => PostgresType::PrincipalType,
            Self::PolicyEffect => PostgresType::PolicyEffect,
            Self::Continuation => PostgresType::Continuation,
        })
    }
}

impl From<&PostgresType> for ExpressionType {
    #[inline]
    fn from(postgres_type: &PostgresType) -> Self {
        match *postgres_type {
            PostgresType::Array(ref element) => Self::array(Self::from(&**element)),
            PostgresType::Bool => Self::Bool,
            PostgresType::Int4 => Self::Int4,
            PostgresType::Int8 => Self::Int8,
            PostgresType::Float8 => Self::Float8,
            PostgresType::Numeric => Self::Numeric,
            PostgresType::Text => Self::TEXT,
            PostgresType::Uuid => Self::Uuid,
            PostgresType::TimestampTz => Self::TimestampTz,
            PostgresType::TstzRange => Self::TstzRange,
            PostgresType::JsonB => Self::JsonB,
            PostgresType::JsonPath => Self::JsonPath,
            PostgresType::Vector { dimensions } => Self::Vector { dimensions },
            PostgresType::Bit => Self::Bit,
            PostgresType::EntityEdgeKind => Self::EntityEdgeKind,
            PostgresType::EdgeDirection => Self::EdgeDirection,
            PostgresType::PrincipalType => Self::PrincipalType,
            PostgresType::PolicyEffect => Self::PolicyEffect,
            PostgresType::Continuation => Self::Continuation,
        }
    }
}

/// Whether an [`Expression`] evaluates to SQL `NULL`.
///
/// [`Nullability`] says whether a schema column can hold `NULL`. An expression can also be `NULL`
/// for every row, which [`Null`](Self::Null) says. [`Nullable`](Self::Nullable) claims nothing
/// and is the answer for an expression that nothing is known about.
///
/// The variants form a join-semilattice under [`join`](Self::join). [`Nullable`](Self::Nullable)
/// is the top, and [`NonNull`](Self::NonNull) and [`Null`](Self::Null) are incomparable below it.
///
/// [`Expression`]: super::Expression
#[derive(Debug, Copy, Clone, PartialEq, Eq)]
pub enum ExpressionNullability {
    /// The expression never evaluates to `NULL`.
    NonNull,
    /// The expression may evaluate to `NULL`.
    Nullable,
    /// The expression always evaluates to `NULL`.
    Null,
}

impl ExpressionNullability {
    /// Returns the nullability of an operation that is `NULL` exactly when an operand is.
    #[inline]
    #[must_use]
    pub const fn propagate(self, other: Self) -> Self {
        match (self, other) {
            (Self::Null, _) | (_, Self::Null) => Self::Null,
            (Self::Nullable, _) | (_, Self::Nullable) => Self::Nullable,
            (Self::NonNull, Self::NonNull) => Self::NonNull,
        }
    }

    /// Returns the nullability of `COALESCE(<self>, <fallback>)`.
    #[inline]
    #[must_use]
    pub const fn coalesce(self, fallback: Self) -> Self {
        match (self, fallback) {
            (Self::NonNull, _) | (_, Self::NonNull) => Self::NonNull,
            (Self::Null, Self::Null) => Self::Null,
            (Self::Nullable | Self::Null, Self::Nullable) | (Self::Nullable, Self::Null) => {
                Self::Nullable
            }
        }
    }

    /// Returns the least upper bound of `self` and `other`.
    ///
    /// Applies to expressions that pick one operand (such as `CASE`) as well as `AND` and `OR`,
    /// where `NULL AND FALSE` is `FALSE` while `NULL AND TRUE` is `NULL`.
    #[inline]
    #[must_use]
    pub const fn join(self, other: Self) -> Self {
        match (self, other) {
            (Self::NonNull, Self::NonNull) => Self::NonNull,
            (Self::Null, Self::Null) => Self::Null,
            (Self::NonNull | Self::Nullable | Self::Null, _) => Self::Nullable,
        }
    }

    /// Returns the greatest lower bound of `self` and `other`, or `self` if they conflict.
    ///
    /// Combines two nullability facts about the same expression. [`Self::NonNull`] and
    /// [`Self::Null`] have no common lower bound. In that case `self` is kept.
    #[inline]
    #[must_use]
    pub const fn meet(self, other: Self) -> Self {
        match (self, other) {
            (Self::Nullable, other) => other,
            (Self::NonNull | Self::Null, _) => self,
        }
    }
}

impl From<Nullability> for ExpressionNullability {
    #[inline]
    fn from(nullability: Nullability) -> Self {
        match nullability {
            Nullability::NonNull => Self::NonNull,
            Nullability::Nullable => Self::Nullable,
        }
    }
}

/// The type and the nullability of an [`Expression`].
///
/// [`Expression`]: super::Expression
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpressionInfo {
    pub r#type: ExpressionType,
    pub nullability: ExpressionNullability,
}

impl ExpressionInfo {
    /// The info of an expression that nothing is known about.
    pub const UNKNOWN: Self = Self {
        r#type: ExpressionType::Unknown,
        nullability: ExpressionNullability::Nullable,
    };

    /// Creates a new [`ExpressionInfo`] with the given type and nullability.
    #[inline]
    #[must_use]
    pub const fn new(r#type: ExpressionType, nullability: ExpressionNullability) -> Self {
        Self {
            r#type,
            nullability,
        }
    }
}
