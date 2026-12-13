use crate::store::postgres::query::CatalogType;

mod derive;
mod effects;
mod nullability;
mod r#type;

pub use self::{
    effects::ExpressionEffects, nullability::ExpressionNullability, r#type::ExpressionType,
};

/// Operand type passed to [`Operator::resolve`].
#[derive(Copy, Clone)]
enum Operand {
    Untyped,
    Typed(CatalogType),
}

impl Operand {
    const fn catalog_type(self) -> Option<CatalogType> {
        match self {
            Self::Untyped => None,
            Self::Typed(r#type) => Some(r#type),
        }
    }
}

/// Static type, nullability, and evaluation effects tracked for an [`Expression`].
///
/// A caller that knows more than the derivation states [`Self::type`] and [`Self::nullability`].
/// [`Self::effects`] are always derived from the syntax of the expression and its operands.
///
/// [`Expression`]: super::Expression
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpressionInfo {
    pub r#type: ExpressionType,
    pub nullability: ExpressionNullability,
    pub effects: ExpressionEffects,
}

impl ExpressionInfo {
    /// Conservative default (`Unknown`, `Nullable`, every effect set) when nothing is known.
    pub const UNKNOWN: Self = Self {
        r#type: ExpressionType::Unknown,
        nullability: ExpressionNullability::Nullable,
        effects: ExpressionEffects::UNKNOWN,
    };

    pub(super) const fn derive(expr: &ExpressionKind) -> Self {
        super::derive::derive(expr)
    }

    // effects stay at their conservative default until `Expression` derives them.
    #[inline]
    #[must_use]
    pub(super) const fn new(r#type: ExpressionType, nullability: ExpressionNullability) -> Self {
        Self {
            r#type,
            nullability,
            effects: ExpressionEffects::UNKNOWN,
        }
    }
}
