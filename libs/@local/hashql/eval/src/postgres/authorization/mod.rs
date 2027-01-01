//! Grafts actor-specific authorization onto compiled queries at runtime.
//!
//! The compilation pipeline produces actor-agnostic queries. This module patches them with runtime
//! conditions:
//!
//! - **Policy** ([`policy`]): permit and forbid admission conditions added to `WHERE`.
//! - **Protection** ([`protection`]): property masking applied inside the `entity_editions`
//!   `LATERAL` subquery.

use core::{alloc::Allocator, mem};

use hash_graph_authorization::policies::PolicyComponents;
use hash_graph_postgres_store::store::postgres::query::{
    Constant, Expression, FromItem, Function, PostgresType, SelectExpression, SimpleSelect, Table,
    TableName,
    table::{self, DatabaseColumn as _},
};
use hash_graph_store::filter::protection::PropertyProtectionFilterConfig;

use self::{
    policy::{PolicyTranslation, PolicyTranslationUnit},
    protection::ProtectionTranslationUnit,
};
use super::{
    PatchPreparedQueryLayer,
    parameters::AuxiliaryParameters,
    prepared::{PatchContext, PatchPreparedQuery},
    projections::{EntityEditionColumns, EntityEditionsProjection},
};

mod policy;
mod protection;
#[cfg(test)]
mod tests;

fn find_from_by_name<'from, 'id>(
    from: &'from mut FromItem<'id>,
    needle: &TableName<'_>,
) -> Option<&'from mut FromItem<'id>> {
    match from {
        FromItem::Table {
            only: _,
            table: _,
            alias: Some(alias),
            column_aliases: _,
            tablesample: _,
        } if *needle == *alias => Some(from),
        FromItem::Subquery {
            lateral: _,
            statement: _,
            alias: Some(alias),
            column_aliases: _,
        } if *needle == *alias => Some(from),
        FromItem::Function {
            lateral: _,
            function: _,
            with_ordinality: _,
            alias: Some(alias),
            column_aliases: _,
        } if *needle == *alias => Some(from),
        FromItem::JoinUsing {
            left: _,
            join_type: _,
            right: _,
            columns: _,
            alias: Some(alias),
        } if *needle == *alias => Some(from),
        FromItem::JoinOn {
            left,
            join_type: _,
            right,
            condition: _,
        }
        | FromItem::JoinUsing {
            left,
            join_type: _,
            right,
            columns: _,
            alias: _,
        }
        | FromItem::CrossJoin { left, right }
        | FromItem::NaturalJoin {
            left,
            join_type: _,
            right,
        } => {
            // right-biased traversal finds leaf joins first in our left-heavy FROM tree.
            find_from_by_name(right, needle).or_else(|| find_from_by_name(left, needle))
        }
        FromItem::Table { .. } | FromItem::Subquery { .. } | FromItem::Function { .. } => None,
    }
}

/// Rewrites projected `properties` and `property_metadata` expressions to strip protected keys.
struct PropertyMask<'patch, A: Allocator> {
    keys: &'patch Expression,
    parameters: &'patch mut AuxiliaryParameters<A>,
}

impl<A: Allocator> PropertyMask<'_, A> {
    /// Removes `self.keys` from the top-level `properties` object.
    ///
    /// ```sql
    /// (<properties> - <keys>)
    /// ```
    fn properties(&self, properties: Expression) -> Expression {
        // group the subtraction before outer JSON operators bind to it.
        properties.subtract(self.keys.clone()).grouped()
    }

    /// Removes `self.keys` from the per-property metadata stored under `value`.
    ///
    /// ```sql
    /// jsonb_set(<metadata>, $path, COALESCE(<metadata>->'value', jsonb_build_object()) - <keys>)
    /// ```
    fn metadata(&mut self, metadata: Expression) -> Expression
    where
        A: Clone,
    {
        let values = metadata
            .clone()
            .json_extract("value")
            .coalesce(Expression::json_build_object([]));
        let path = self.parameters.push(
            ["value"].as_slice(),
            PostgresType::Array(Box::new(PostgresType::Text)),
        );

        Expression::from(Function::JsonSet {
            target: Box::new(metadata),
            path: Box::new(path),
            value: Box::new(values.subtract(self.keys.clone())),
        })
    }
}

/// Grafts property-protection masks onto an `entity_editions` `LATERAL` subquery.
struct EditionMaskGraft {
    editions: EntityEditionsProjection,
}

impl EditionMaskGraft {
    fn subquery_select<'from>(&self, from: &'from mut FromItem<'_>) -> &'from mut SimpleSelect {
        let reference = Table::EntityEditions.aliased_name(self.editions.alias());
        let Some(FromItem::Subquery { statement, .. }) = find_from_by_name(from, &reference) else {
            unreachable!("requested entity_editions alias missing from FROM clause");
        };

        statement
            .select_clause
            .as_simple_mut()
            .unwrap_or_else(|| unreachable!("entity_editions subquery is never a set operation"))
    }

    #[cfg(debug_assertions)]
    fn assert_no_sensitive_columns(&self, from: &mut FromItem<'_>) {
        let entity_editions_select = self.subquery_select(from);

        for column in &entity_editions_select.selects {
            if let SelectExpression::Expression {
                output_name: Some(alias),
                ..
            } = column
            {
                let alias = alias.as_ref();
                for candidate in table::EntityEditions::ALL {
                    if EntityEditionColumns::MASKED.contains(candidate) {
                        debug_assert_ne!(
                            alias,
                            candidate.name().as_str(),
                            "unmasked sensitive column `{alias}` exposed in entity_editions \
                             LATERAL",
                        );
                    }
                }
            }
        }
    }

    fn graft<A>(&self, from: &mut FromItem<'_>, mut mask: PropertyMask<'_, A>)
    where
        A: Allocator + Clone,
    {
        #[cfg(debug_assertions)]
        let expected_masked_columns = self.editions.columns().masked_column_count();
        #[cfg(debug_assertions)]
        debug_assert!(
            expected_masked_columns >= 1,
            "EditionMaskGraft::graft called without any requested masked columns",
        );

        let entity_editions_select = self.subquery_select(from);

        #[cfg(debug_assertions)]
        let mut grafted_columns = 0_usize;

        for column in &mut entity_editions_select.selects {
            let SelectExpression::Expression {
                expression,
                output_name: Some(alias),
            } = column
            else {
                unreachable!("build_entity_editions assigns an output alias to every projection");
            };

            let is_metadata =
                alias.as_ref() == table::EntityEditions::PropertyMetadata.name().as_str();
            if alias.as_ref() == table::EntityEditions::Properties.name().as_str() || is_metadata {
                let base = mem::replace(expression, Constant::Null.into());

                *expression = if is_metadata {
                    mask.metadata(base)
                } else {
                    mask.properties(base)
                };

                #[cfg(debug_assertions)]
                {
                    grafted_columns += 1;
                }
            }
        }

        #[cfg(debug_assertions)]
        debug_assert_eq!(
            grafted_columns, expected_masked_columns,
            "entity_editions LATERAL must mask every projected sensitive column; expected \
             {expected_masked_columns}, grafted {grafted_columns}",
        );
    }
}

/// Patch layer that grafts actor-specific authorization onto a compiled query.
///
/// Adds two kinds of runtime conditions:
///
/// - **Policy admission**: permit/forbid conditions appended to `WHERE`.
/// - **Property masking**: `CASE WHEN` expressions grafted into the `entity_editions` `LATERAL`
///   subquery that strip protected property keys from `properties` and `property_metadata.value`.
///
/// This layer must be the innermost in the [`PreparedQueryPatch`] pipeline. It locates the
/// `entity_editions` `LATERAL` by the alias assigned during compilation. If an outer layer
/// introduced its own `entity_editions`, the graft would patch the wrong node and bypass masking.
///
/// [`PreparedQueryPatch`]: super::PreparedQueryPatch
pub struct AuthorizationPatch<'policy, 'path> {
    policy: &'policy PolicyComponents,
    properties: &'policy PropertyProtectionFilterConfig<'path>,
}

impl<'policy, 'path> AuthorizationPatch<'policy, 'path> {
    #[must_use]
    pub const fn new(
        policy: &'policy PolicyComponents,
        properties: &'policy PropertyProtectionFilterConfig<'path>,
    ) -> Self {
        Self { policy, properties }
    }
}

impl<A, S> PatchPreparedQueryLayer<A, S> for AuthorizationPatch<'_, '_>
where
    A: Allocator + Clone,
    S: Allocator,
{
    fn patch_query<N>(
        &self,
        context: &mut PatchContext<'_, A>,
        query: &mut super::PreparedQuery<'_, A>,
        scratch: S,
        next: &N,
    ) where
        N: PatchPreparedQuery<A, S>,
    {
        let mut policy = PolicyTranslationUnit {
            projections: &mut context.projections,
            parameters: &mut query.auxiliary_parameters,
            actor_id: self.policy.actor_id(),
        };
        let PolicyTranslation { condition } =
            policy.transpile(query.vertex_type, self.policy, &scratch);

        query
            .statement
            .select_clause
            .as_simple_mut()
            .unwrap_or_else(|| {
                unreachable!("prepared queries always have a top-level SimpleSelect")
            })
            .add_condition(condition, |lhs, rhs| Expression::all(vec![lhs, rhs]));

        // lower protection before join assembly to register its join demands (such as
        // `entity_edition_cache` for `TypeBaseUrls`), then graft the resulting mask after building
        // those joins.
        let entity_editions = context.projections.entity_editions();

        let keys_to_remove = entity_editions
            .filter(|editions| editions.columns().needs_property_masking())
            .and_then(|_| {
                let mut protection = ProtectionTranslationUnit {
                    projections: &mut context.projections,
                    parameters: &mut query.auxiliary_parameters,
                    actor_id: self.policy.actor_id(),
                };

                protection
                    .transpile(self.policy, self.properties)
                    .keys_to_remove
            });

        next.patch_query(context, query, scratch);

        let select = query
            .statement
            .select_clause
            .as_simple_mut()
            .unwrap_or_else(|| unreachable!("prepared queries always have a select clause"));

        let Some(editions) = entity_editions else {
            return;
        };

        let from = select
            .from
            .as_mut()
            .unwrap_or_else(|| unreachable!("prepared queries always have a from value"));

        let graft = EditionMaskGraft { editions };
        let Some(keys_to_remove) = keys_to_remove else {
            #[cfg(debug_assertions)]
            if !editions.columns().needs_property_masking() {
                graft.assert_no_sensitive_columns(from);
            }

            return;
        };

        graft.graft(
            from,
            PropertyMask {
                keys: &keys_to_remove,
                parameters: &mut query.auxiliary_parameters,
            },
        );
    }
}
