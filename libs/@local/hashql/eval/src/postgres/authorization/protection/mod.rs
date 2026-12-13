use core::alloc::Allocator;

use hash_graph_authorization::policies::PolicyComponents;
use hash_graph_postgres_store::store::postgres::query::{
    Constant, Expression, PostgresType, table,
};
use hash_graph_store::filter::{
    Parameter,
    protection::{
        PropertyFilter, PropertyFilterEntityQueryPath, PropertyFilterExpression,
        PropertyFilterExpressionList, PropertyProtectionFilterConfig,
    },
};
use type_system::{ontology::BaseUrl, principal::actor::ActorId};

use crate::postgres::{parameters::AuxiliaryParameters, projections::AuxiliaryProjections};

#[cfg(test)]
mod tests;

/// Mask expression produced by lowering property protection rules.
///
/// When present, this expression evaluates to a `text[]` of property base URLs to strip from
/// `properties` and `property_metadata.value` inside the `entity_editions` `LATERAL` subquery.
pub(super) struct ProtectionTranslation {
    /// [`None`] skips masking.
    pub keys_to_remove: Option<Expression>,
}

/// Lowers [`PropertyProtectionFilterConfig`] into a mask expression.
///
/// Borrows shared projections and parameters so policy and protection lowering accumulate into the
/// same patch.
pub(crate) struct ProtectionTranslationUnit<'parent, A: Allocator> {
    pub projections: &'parent mut AuxiliaryProjections,
    pub parameters: &'parent mut AuxiliaryParameters<A>,
    pub actor_id: Option<ActorId>,
}

impl<A: Allocator> ProtectionTranslationUnit<'_, A> {
    /// Resolves a query path to its backing column.
    fn resolve_path(&mut self, path: PropertyFilterEntityQueryPath) -> Expression {
        match path {
            // base.entity_uuid
            PropertyFilterEntityQueryPath::Uuid => self
                .projections
                .temporal_metadata()
                .column(&table::EntityTemporalMetadata::EntityUuid),
            // eec.base_urls
            PropertyFilterEntityQueryPath::TypeBaseUrls => self
                .projections
                .entity_edition_cache()
                .column(&table::EntityEditionCache::BaseUrls),
        }
    }

    /// Resolves a filter operand to a SQL expression.
    ///
    /// Returns [`None`] for an actor operand when no actor is present.
    fn resolve_expression(
        &mut self,
        expression: &PropertyFilterExpression<'_>,
    ) -> Option<Expression>
    where
        A: Clone,
    {
        match expression {
            &PropertyFilterExpression::Path { path } => Some(self.resolve_path(path)),
            PropertyFilterExpression::Parameter { parameter } => Some(match parameter {
                &Parameter::Boolean(bool) => self.parameters.push(bool, PostgresType::Bool),
                Parameter::Decimal(decimal) => {
                    // quirk of `ToSql` from `Real`, which serializes through `f64`/`f32`.
                    self.parameters.push(decimal.clone(), PostgresType::Float8)
                }
                Parameter::Text(text) => self
                    .parameters
                    .push(text.clone().into_owned(), PostgresType::Text),
                Parameter::Vector(embedding) => self.parameters.push(
                    embedding.to_owned(),
                    PostgresType::Vector { dimensions: None },
                ),
                Parameter::Any(value) => self.parameters.push(value.clone(), PostgresType::JsonB),
                &Parameter::Uuid(uuid) => self.parameters.push(uuid, PostgresType::Uuid),
                Parameter::OntologyTypeVersion(version) => self
                    .parameters
                    .push(version.clone().into_owned(), PostgresType::Int8),
                &Parameter::Timestamp(timestamp) => {
                    self.parameters.push(timestamp, PostgresType::TimestampTz)
                }
            }),
            PropertyFilterExpression::ActorId => {
                Some(self.parameters.push(self.actor_id?, PostgresType::Uuid))
            }
        }
    }

    /// Resolves `operands` and rolls back parameters and joins if any is absent.
    fn resolve_operands<const N: usize>(
        &mut self,
        operands: [&PropertyFilterExpression<'_>; N],
    ) -> Option<[Expression; N]>
    where
        A: Clone,
    {
        let checkpoint = self.parameters.checkpoint();
        let projections = self.projections.snapshot();

        let result = operands.try_map(|operand| self.resolve_expression(operand));
        if result.is_none() {
            self.parameters.rollback(checkpoint);
            *self.projections = projections;
        }

        result
    }

    /// Lowers a [`PropertyFilter`] condition tree into a SQL boolean expression.
    fn lower_filter(&mut self, filter: &PropertyFilter<'_>) -> Expression
    where
        A: Clone,
    {
        match filter {
            PropertyFilter::All(filters) => Expression::all(
                filters
                    .iter()
                    .map(|filter| self.lower_filter(filter))
                    .collect(),
            ),
            PropertyFilter::Any(filters) => Expression::any(
                filters
                    .iter()
                    .map(|filter| self.lower_filter(filter))
                    .collect(),
            ),
            // anonymous requests have no actor identity to match. Equality is false and inequality
            // is true to preserve non-owner masking.
            PropertyFilter::Equal(lhs, rhs) => self
                .resolve_operands([lhs, rhs])
                .map_or(Expression::from(Constant::Boolean(false)), |[lhs, rhs]| {
                    Expression::equal(lhs, rhs)
                }),
            PropertyFilter::NotEqual(lhs, rhs) => self
                .resolve_operands([lhs, rhs])
                .map_or(Expression::from(Constant::Boolean(true)), |[lhs, rhs]| {
                    Expression::not_equal(lhs, rhs)
                }),
            // $lhs = ANY($rhs)
            PropertyFilter::In(lhs, rhs) => {
                let Some(lhs) = self.resolve_expression(lhs) else {
                    return Expression::from(Constant::Boolean(false));
                };

                let rhs = match rhs {
                    &PropertyFilterExpressionList::Path { path } => self.resolve_path(path),
                };

                Expression::r#in(lhs, rhs)
            }
        }
    }

    /// Builds the mask expression for a single protected property.
    ///
    /// ```sql
    /// CASE WHEN (<condition>) IS NOT FALSE
    ///      THEN ARRAY[$url]::text[]
    ///      ELSE ARRAY[]::text[]
    /// END
    /// ```
    ///
    /// Only an explicitly false condition leaves the property visible. A true or SQL `NULL`
    /// condition masks it.
    fn lower_property_filter(
        &mut self,
        property_url: BaseUrl,
        filter: &PropertyFilter<'_>,
    ) -> Expression
    where
        A: Clone,
    {
        let condition = self.lower_filter(filter);
        let url = self.parameters.push(property_url, PostgresType::Text);

        Expression::case_when(
            [(
                condition.grouped().is_not_false(),
                Expression::array_literal([url], PostgresType::Text),
            )],
            Some(Expression::array_literal([], PostgresType::Text)),
        )
    }

    /// Lowers `config` into a `text[]` expression of property base URLs to mask.
    ///
    /// ```sql
    /// (CASE ... END || CASE ... END || ...)
    /// ```
    ///
    /// Yields `None` when `config` is empty or `policy` grants instance-admin access.
    pub(crate) fn transpile(
        &mut self,
        policy: &PolicyComponents,
        config: &PropertyProtectionFilterConfig<'_>,
    ) -> ProtectionTranslation
    where
        A: Clone,
    {
        if config.is_empty() || policy.is_instance_admin() {
            return ProtectionTranslation {
                keys_to_remove: None,
            };
        }

        // (CASE ... || CASE ... || ...)
        let keys_to_remove = config
            .property_filters()
            .iter()
            .map(|(property_url, filter)| self.lower_property_filter(property_url.clone(), filter))
            .reduce(Expression::concatenate)
            .map(Expression::grouped);

        ProtectionTranslation { keys_to_remove }
    }
}
