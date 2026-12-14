use core::alloc::Allocator;

use hash_graph_authorization::policies::{
    Effect, OptimizationData, PolicyComponents,
    action::ActionName,
    resource::{EntityResourceConstraint, EntityResourceFilter, ResourceConstraint},
};
use hash_graph_postgres_store::store::postgres::query::{
    Constant, Expression, PostgresType, table,
};
use hashql_mir::pass::execution::VertexType;
use type_system::{
    ontology::{BaseUrl, VersionedUrl},
    principal::actor::ActorId,
};

use crate::postgres::{parameters::AuxiliaryParameters, projections::AuxiliaryProjections};

#[cfg(test)]
mod tests;

/// `WHERE` condition produced by lowering permit and forbid policies.
pub(super) struct PolicyTranslation {
    pub condition: Expression,
}

/// Lowers [`PolicyComponents`] into a SQL condition.
///
/// Borrows shared projections and parameters so policy and protection lowering accumulate into the
/// same patch.
pub(crate) struct PolicyTranslationUnit<'parent, A: Allocator> {
    pub projections: &'parent mut AuxiliaryProjections,
    pub parameters: &'parent mut AuxiliaryParameters<A>,
    pub actor_id: Option<ActorId>,
}

impl<A: Allocator> PolicyTranslationUnit<'_, A> {
    /// Checks whether the entity has a specific `(base_url, version)` type pair.
    ///
    /// ```sql
    /// eec.versioned_urls @> ARRAY[$url]::text[]
    /// ```
    fn convert_is_of_type(&mut self, url: VersionedUrl) -> Expression
    where
        A: Clone,
    {
        let cache = self.projections.entity_edition_cache();
        let parameter = self.parameters.push(url, PostgresType::Text);

        // `entity_edition_cache_versioned_urls` uses `array_ops` GIN, which indexes `@>`.
        cache
            .column(&table::EntityEditionCache::VersionedUrls)
            .contains(Expression::array_literal([parameter], PostgresType::Text))
    }

    /// Checks whether the entity has any type with the given base URL (any version).
    ///
    /// ```sql
    /// eec.base_urls @> ARRAY[$base]::text[]
    /// ```
    fn convert_is_of_base_type(&mut self, base_url: BaseUrl) -> Expression
    where
        A: Clone,
    {
        let cache = self.projections.entity_edition_cache();
        let base_url = self.parameters.push(base_url, PostgresType::Text);

        // `entity_edition_cache_base_urls` uses `array_ops` GIN, which indexes `@>`.
        cache
            .column(&table::EntityEditionCache::BaseUrls)
            .contains(Expression::array_literal([base_url], PostgresType::Text))
    }

    /// Checks whether the entity's original creator is the current actor.
    ///
    /// ```sql
    /// ids.created_by_id = $actor
    /// ```
    ///
    /// Evaluates to `FALSE` when no actor is present.
    fn convert_created_by_principal(&mut self) -> Expression
    where
        A: Clone,
    {
        let Some(actor_id) = self.actor_id else {
            return Expression::from(Constant::Boolean(false));
        };

        let actor = self.parameters.push(actor_id, PostgresType::Uuid);

        let created_by = self
            .projections
            .entity_ids()
            .column(&table::EntityIds::CreatedById);

        Expression::equal(created_by, actor)
    }

    /// Checks whether the entity carries the read-only flag.
    ///
    /// ```sql
    /// ids.read_only
    /// ```
    ///
    /// Because the column is `NOT NULL`, the bare boolean reference is two-valued and safe under
    /// negation.
    fn convert_is_read_only(&mut self) -> Expression {
        self.projections
            .entity_ids()
            .column(&table::EntityIds::ReadOnly)
    }

    /// Converts an [`EntityResourceFilter`] tree into a SQL [`Expression`].
    fn convert_entity_resource_filter(&mut self, filter: &EntityResourceFilter) -> Expression
    where
        A: Clone,
    {
        match filter {
            EntityResourceFilter::All { filters } => Expression::all(
                filters
                    .iter()
                    .map(|filter| self.convert_entity_resource_filter(filter))
                    .collect(),
            ),
            EntityResourceFilter::Any { filters } => Expression::any(
                filters
                    .iter()
                    .map(|filter| self.convert_entity_resource_filter(filter))
                    .collect(),
            ),
            EntityResourceFilter::Not { filter } => {
                self.convert_entity_resource_filter(filter).not()
            }
            EntityResourceFilter::IsOfType { entity_type } => {
                self.convert_is_of_type(entity_type.clone())
            }
            EntityResourceFilter::IsOfBaseType { entity_type } => {
                self.convert_is_of_base_type(entity_type.clone())
            }
            EntityResourceFilter::CreatedByPrincipal => self.convert_created_by_principal(),
            EntityResourceFilter::IsReadOnly => self.convert_is_read_only(),
        }
    }

    /// Converts a [`ResourceConstraint`] into a SQL [`Expression`].
    ///
    /// Non-entity resource types (entity types, property types, data types, and meta) produce
    /// `FALSE` because they cannot match entity rows.
    ///
    /// SQL `NOT` preserves `NULL`. Only `TRUE` satisfies the final `WHERE`, including negated
    /// forbid predicates.
    fn convert_resource_constraint(&mut self, constraint: &ResourceConstraint) -> Expression
    where
        A: Clone,
    {
        match constraint {
            &ResourceConstraint::Web { web_id } => {
                let parameter = self.parameters.push(web_id, PostgresType::Uuid);

                // base.web_id = $N
                Expression::equal(
                    self.projections
                        .temporal_metadata()
                        .column(&table::EntityTemporalMetadata::WebId),
                    parameter,
                )
            }
            &ResourceConstraint::Entity(EntityResourceConstraint::Exact { id }) => {
                let parameter = self.parameters.push(id, PostgresType::Uuid);

                // base.entity_uuid = $N
                Expression::equal(
                    self.projections
                        .temporal_metadata()
                        .column(&table::EntityTemporalMetadata::EntityUuid),
                    parameter,
                )
            }
            ResourceConstraint::Entity(EntityResourceConstraint::Web { web_id, filter }) => {
                let lhs =
                    self.convert_resource_constraint(&ResourceConstraint::Web { web_id: *web_id });
                let rhs = self.convert_entity_resource_filter(filter);

                Expression::all(vec![lhs, rhs])
            }
            ResourceConstraint::Entity(EntityResourceConstraint::Any { filter }) => {
                self.convert_entity_resource_filter(filter)
            }
            ResourceConstraint::EntityType(_)
            | ResourceConstraint::PropertyType(_)
            | ResourceConstraint::DataType(_)
            | ResourceConstraint::Meta(_) => Expression::from(Constant::Boolean(false)),
        }
    }

    /// Adds batched permit expressions from pre-analyzed [`OptimizationData`].
    fn optimize(
        &mut self,
        permits: &mut Option<Vec<Expression>>,
        OptimizationData {
            permitted_entity_uuids,
            permitted_entity_type_uuids: _,
            permitted_property_type_uuids: _,
            permitted_data_type_uuids: _,
            permitted_web_ids,
        }: &OptimizationData,
    ) where
        A: Clone,
    {
        let temporal_metadata = self.projections.temporal_metadata();

        match &**permitted_entity_uuids {
            [] => {}
            &[entity_uuid] => {
                let parameter = self.parameters.push(entity_uuid, PostgresType::Uuid);

                // base.entity_uuid = $N
                permits.get_or_insert_default().push(Expression::equal(
                    temporal_metadata.column(&table::EntityTemporalMetadata::EntityUuid),
                    parameter,
                ));
            }
            entity_uuids => {
                let parameter = self.parameters.push(
                    entity_uuids.to_vec(),
                    PostgresType::Array(Box::new(PostgresType::Uuid)),
                );

                // base.entity_uuid = ANY($N::uuid[])
                permits.get_or_insert_default().push(Expression::r#in(
                    temporal_metadata.column(&table::EntityTemporalMetadata::EntityUuid),
                    parameter,
                ));
            }
        }

        match &**permitted_web_ids {
            [] => {}
            &[web_id] => {
                let parameter = self.parameters.push(web_id, PostgresType::Uuid);

                // base.web_id = $N
                permits.get_or_insert_default().push(Expression::equal(
                    temporal_metadata.column(&table::EntityTemporalMetadata::WebId),
                    parameter,
                ));
            }
            web_ids => {
                let parameter = self.parameters.push(
                    web_ids.to_vec(),
                    PostgresType::Array(Box::new(PostgresType::Uuid)),
                );

                // base.web_id = ANY($N::uuid[])
                permits.get_or_insert_default().push(Expression::r#in(
                    temporal_metadata.column(&table::EntityTemporalMetadata::WebId),
                    parameter,
                ));
            }
        }
    }

    /// Lowers entity policies in `policy` into a single `WHERE` admission condition.
    ///
    /// ```sql
    /// (<permit_1> OR ...) AND NOT(<forbid_1> OR ...)
    /// ```
    ///
    /// Short-circuits to `FALSE` on a blank forbid or when no permit matches, and to `TRUE` on a
    /// blank permit with no forbids.
    pub(crate) fn transpile<S>(
        &mut self,
        vertex_type: VertexType,
        policy: &PolicyComponents,
        scratch: S,
    ) -> PolicyTranslation
    where
        S: Allocator,
        A: Clone,
    {
        let action = match vertex_type {
            VertexType::Entity => ActionName::ViewEntity,
        };
        let projections_snapshot = self.projections.snapshot();

        let policies = policy.extract_filter_policies(action);
        let optimization_data = policy.optimization_data(action);

        let mut permit_constraints = Vec::new_in(&scratch);
        let mut forbid_constraints = Vec::new_in(&scratch);
        let mut blank_permit = false;

        for (effect, constraint) in policies {
            match (effect, constraint) {
                (Effect::Permit, _) if blank_permit => {}
                (Effect::Permit, None) => {
                    blank_permit = true;
                    permit_constraints.clear();
                }
                (Effect::Forbid, None) => {
                    // restore the projection snapshot and deny everything with no further lowering.
                    *self.projections = projections_snapshot;

                    return PolicyTranslation {
                        condition: Expression::from(Constant::Boolean(false)),
                    };
                }
                (Effect::Permit, Some(constraint)) => {
                    permit_constraints.push(constraint);
                }
                (Effect::Forbid, Some(constraint)) => {
                    forbid_constraints.push(constraint);
                }
            }
        }

        let permit_capacity = if blank_permit {
            0
        } else {
            permit_constraints.len()
                + usize::from(!optimization_data.permitted_entity_uuids.is_empty())
                + usize::from(!optimization_data.permitted_web_ids.is_empty())
        };

        // lower only surviving constraints to SQL.
        let mut permits = (permit_capacity > 0).then(|| {
            let mut expressions = Vec::with_capacity(permit_capacity);
            expressions.extend(
                permit_constraints
                    .into_iter()
                    .map(|constraint| self.convert_resource_constraint(constraint)),
            );

            expressions
        });

        if !blank_permit {
            self.optimize(&mut permits, optimization_data);
        }

        let permits = permits.map(Expression::any);

        // no permits means deny-all regardless of forbids; return early to avoid lowering forbid
        // constraints and registering unused parameters or joins.
        if !blank_permit && permits.is_none() {
            return PolicyTranslation {
                condition: Expression::from(Constant::Boolean(false)),
            };
        }

        let forbids = Some(forbid_constraints)
            .filter(|constraints| !constraints.is_empty())
            .map(|constraints| {
                constraints
                    .into_iter()
                    .map(|constraint| self.convert_resource_constraint(constraint))
                    .collect()
            })
            .map(Expression::any);

        let expression = match (blank_permit, permits, forbids) {
            // blank permit, no forbids: allow all
            (true, _, None) => Expression::from(Constant::Boolean(true)),
            // blank permit + forbids: allow everything except forbidden
            (true, _, Some(forbids)) => forbids.not(),
            // constrained permits only
            (false, Some(permits), None) => permits,
            // constrained permits + forbids
            (false, Some(permits), Some(forbids)) => Expression::all(vec![permits, forbids.not()]),
            // unreachable: handled by early return above
            (false, None, _) => unreachable!("no-permit case returned early"),
        };

        PolicyTranslation {
            condition: expression,
        }
    }
}
