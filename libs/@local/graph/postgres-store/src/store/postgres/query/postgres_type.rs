use core::{fmt, fmt::Formatter, num::NonZero};

use postgres_types::Type;

use crate::store::postgres::query::Transpile;

/// Number of bits of a `bit(n)` type, between 1 and [`Self::MAX`].
#[derive(Debug, Copy, Clone, PartialEq, Eq, Hash)]
pub struct BitWidth(NonZero<u32>);

impl BitWidth {
    /// Maximum `bit(n)` width accepted by Postgres (`MaxAttrSize * BITS_PER_BYTE`).
    ///
    /// - <https://github.com/postgres/postgres/blob/REL_18_1/src/backend/utils/adt/varbit.c>
    pub const MAX: Self = Self(NonZero::new(83_886_080).expect("should be non-zero"));

    /// Constructs a [`BitWidth`] from `width`, or `None` if it is zero or above [`Self::MAX`].
    #[must_use]
    pub const fn new(width: u32) -> Option<Self> {
        match NonZero::new(width) {
            Some(width) if width.get() <= Self::MAX.0.get() => Some(Self(width)),
            Some(_) | None => None,
        }
    }

    /// Non-zero bit count.
    #[must_use]
    pub const fn get(self) -> NonZero<u32> {
        self.0
    }
}

impl fmt::Display for BitWidth {
    fn fmt(&self, fmt: &mut Formatter) -> fmt::Result {
        fmt::Display::fmt(&self.0, fmt)
    }
}

/// The Postgres type a value is stored as.
///
/// Storage-level counterpart to the semantic [`ParameterType`]: one variant per Postgres type the
/// schema uses, transpiling to the type's SQL name in casts. Built-in names come from
/// [`postgres_types::Type`] so the transpiled SQL matches the wire library. Extension and
/// user-defined types carry their catalog name.
///
/// [`ParameterType`]: hash_graph_store::filter::ParameterType
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PostgresType {
    Array(Box<Self>),
    Bool,
    Int4,
    Int8,
    Float8,
    Numeric,
    Text,
    Uuid,
    TimestampTz,
    TstzRange,
    JsonB,
    JsonPath,
    // `pgvector` embedding vector
    Vector {
        /// The vector's component count, rendered as `vector(n)` when present.
        ///
        /// A cast to a dimensioned vector type asserts the count and fails the query when the
        /// value disagrees. `None` casts to the undimensioned `vector` type, which accepts any
        /// length.
        dimensions: Option<usize>,
    },
    // bit string of a fixed width
    Bit {
        /// The number of bits, rendered as `bit(n)`.
        ///
        /// A cast to `bit(n)` truncates or zero-pads the value on the right to `n` bits.
        width: BitWidth,
    },
    // `entity_edge_kind` enum
    EntityEdgeKind,
    // `edge_direction` enum
    EdgeDirection,
    // `principal_type` enum
    PrincipalType,
    // `policy_effect` enum
    PolicyEffect,
    // `continuation` composite driving HashQL evaluation
    Continuation,
}

impl Transpile for PostgresType {
    fn transpile(&self, fmt: &mut Formatter) -> fmt::Result {
        match self {
            Self::Array(inner) => {
                inner.transpile(fmt)?;
                fmt.write_str("[]")
            }
            Self::Bool => fmt.write_str(Type::BOOL.name()),
            Self::Int4 => fmt.write_str(Type::INT4.name()),
            Self::Int8 => fmt.write_str(Type::INT8.name()),
            Self::Float8 => fmt.write_str(Type::FLOAT8.name()),
            Self::Numeric => fmt.write_str(Type::NUMERIC.name()),
            Self::Text => fmt.write_str(Type::TEXT.name()),
            Self::Uuid => fmt.write_str(Type::UUID.name()),
            Self::TimestampTz => fmt.write_str(Type::TIMESTAMPTZ.name()),
            Self::TstzRange => fmt.write_str(Type::TSTZ_RANGE.name()),
            Self::JsonB => fmt.write_str(Type::JSONB.name()),
            Self::JsonPath => fmt.write_str(Type::JSONPATH.name()),
            Self::Vector { dimensions: None } => fmt.write_str("vector"),
            Self::Vector {
                dimensions: Some(dimensions),
            } => write!(fmt, "vector({dimensions})"),
            Self::Bit { width } => write!(fmt, "{}({width})", Type::BIT.name()),
            Self::EntityEdgeKind => fmt.write_str("entity_edge_kind"),
            Self::EdgeDirection => fmt.write_str("edge_direction"),
            Self::PrincipalType => fmt.write_str("principal_type"),
            Self::PolicyEffect => fmt.write_str("policy_effect"),
            Self::Continuation => fmt.write_str("continuation"),
        }
    }
}
