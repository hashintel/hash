use crate::store::postgres::query::{
    CatalogType, Expression, ExpressionKind, SelectClause, SelectExpression, SelectStatement,
};

mod cardinality;
mod collation;
mod conversion;
mod fallibility;
mod nullability;
mod references;
#[cfg(test)]
mod tests;
mod r#type;
mod volatility;

pub use self::{
    cardinality::ExpressionCardinality,
    collation::ExpressionCollation,
    fallibility::ExpressionFallibility,
    nullability::ExpressionNullability,
    references::ExpressionReferences,
    r#type::{ExpressionType, TextFormat},
    volatility::ExpressionVolatility,
};

/// Operand type passed to [`Operator::resolve`].
///
/// [`Operator::resolve`]: crate::store::postgres::query::Operator::resolve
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

/// Single output column of `statement`.
///
/// Yields `None` for a set operation, a `*` projection, or any other number of output columns.
fn output_column(statement: &SelectStatement) -> Option<&Expression> {
    let SelectClause::Simple(select) = &statement.select_clause else {
        return None;
    };

    let [SelectExpression::Expression { expression, .. }] = &*select.selects else {
        return None;
    };

    Some(expression)
}

/// Static facts tracked for an [`Expression`].
///
/// [`Expression::new`] and [`Expression::recompute_info`] derive every fact from
/// [`Expression::kind`] and the info of its operands. The type and nullability of a column
/// reference or a parameter are stated at construction instead, by [`Expression::column`] and
/// [`Expression::parameter`], and so is the collation of a column reference.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpressionInfo {
    pub r#type: ExpressionType,
    pub collation: ExpressionCollation,
    pub nullability: ExpressionNullability,
    pub cardinality: ExpressionCardinality,
    pub volatility: ExpressionVolatility,
    pub fallible: ExpressionFallibility,
    pub references: ExpressionReferences,
}

impl ExpressionInfo {
    /// Derives every fact of an expression of `kind` from the info of its operands.
    pub(super) fn of(kind: &ExpressionKind) -> Self {
        let r#type = ExpressionType::of(kind);

        Self {
            collation: ExpressionCollation::of(kind, &r#type),
            r#type,
            nullability: ExpressionNullability::of(kind),
            cardinality: ExpressionCardinality::of(kind),
            volatility: ExpressionVolatility::of(kind),
            fallible: ExpressionFallibility::of(kind),
            references: ExpressionReferences::of(kind),
        }
    }

    /// Reports whether a rewrite may drop the expression without changing errors or row count.
    ///
    /// Holds when [`Self::fallible`] is [`ExpressionFallibility::Infallible`] and
    /// [`Self::cardinality`] is [`ExpressionCardinality::Unaffected`].
    #[inline]
    #[must_use]
    pub const fn is_removable(&self) -> bool {
        let is_infallible = match self.fallible {
            ExpressionFallibility::Infallible => true,
            ExpressionFallibility::Fallible => false,
        };
        let keeps_cardinality = match self.cardinality {
            ExpressionCardinality::Unaffected => true,
            ExpressionCardinality::Query | ExpressionCardinality::Enclosing => false,
        };

        is_infallible && keeps_cardinality
    }
}
