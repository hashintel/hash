//! A shared view controls the presentation of an entity type. Editing the backing
//! entity also requires permission to edit that type, even through generic writes.

use alloc::{
    borrow::Cow,
    collections::{BTreeMap, BTreeSet},
};

use error_stack::{Report, ResultExt as _, ensure};
use hash_graph_audit::{CallerAttribution, Contextual as _};
use hash_graph_authorization::policies::{
    Effect,
    action::ActionName,
    resource::{EntityResourceConstraint, ResourceConstraint},
    store::{PolicyCreationParams, PolicyFilter, PrincipalFilter, PrincipalStore as _},
};
use hash_graph_store::{
    entity::CreateEntityParams,
    entity_type::{EntityTypeStore as _, HasPermissionForEntityTypesParams},
    error::{EntityCreationError, UpdateError},
};
use hash_status::StatusCode;
use tokio_postgres::GenericClient as _;
use type_system::{
    knowledge::{
        Entity, Property, PropertyValue,
        entity::id::{EntityId, EntityUuid},
    },
    ontology::id::{BaseUrl, VersionedUrl},
    principal::{actor::ActorId, actor_group::WebId, role::RoleName},
};
use uuid::Uuid;

use crate::store::{AsClient, InTransaction, PostgresStore};

const VIEW: &str = "https://hash.ai/@h/types/entity-type/custom-view/";
const CONFIGURATION: &str = "https://hash.ai/@h/types/property-type/view-configuration/";
const SCOPE: &str = "https://hash.ai/@h/types/property-type/scope-key/";

const MAX_VIEWS: usize = 32;

fn invalid_scope() -> Report<UpdateError> {
    Report::new(UpdateError)
        .attach_opaque(StatusCode::InvalidArgument)
        .attach("a custom view must have one layout, a stable identifier and a fixed target scope")
}

fn target_type(scope: &str) -> Result<BaseUrl, Report<UpdateError>> {
    let Some(("type" | "entity", base_url)) = scope.split_once(':') else {
        return Err(invalid_scope());
    };
    BaseUrl::new(base_url.to_owned())
        .change_context(UpdateError)
        .attach_opaque(StatusCode::InvalidArgument)
}

pub(super) struct ViewDefinition {
    scope: String,
    id: Uuid,
    published: bool,
}

pub(super) fn check_create_options(
    params: &CreateEntityParams,
) -> Result<(), Report<EntityCreationError>> {
    // The public permission is derived from the view, never from extra policies
    // supplied by a generic create request.
    ensure!(
        (params.policies.is_empty() && params.decision_time.is_none())
            || !params
                .entity_type_ids
                .iter()
                .any(|id| id.base_url.as_str() == VIEW),
        Report::new(EntityCreationError::InvalidEntities)
            .attach_opaque(StatusCode::InvalidArgument)
    );
    Ok(())
}

pub(super) fn view_definition(
    entity: &Entity,
) -> Result<Option<ViewDefinition>, Report<UpdateError>> {
    let types = &entity.metadata.entity_type_ids;
    if !types.iter().any(|id| id.base_url.as_str() == VIEW) {
        return Ok(None);
    }
    ensure!(
        types.len() == 1
            && entity.link_data.is_none()
            && entity.metadata.record_id.entity_id.draft_id.is_none(),
        invalid_scope()
    );
    let Some((_, Property::Value(PropertyValue::Object(config)))) = entity
        .properties
        .iter()
        .find(|(key, _)| key.as_str() == CONFIGURATION)
    else {
        return Err(invalid_scope());
    };
    let Some(PropertyValue::String(scope)) = config.get(SCOPE) else {
        return Err(invalid_scope());
    };
    let Some(PropertyValue::Object(view)) = config.get("view") else {
        return Err(invalid_scope());
    };
    let Some(PropertyValue::String(raw_id)) = view.get("id") else {
        return Err(invalid_scope());
    };
    let id = Uuid::try_parse(raw_id)
        .change_context(UpdateError)
        .attach_opaque(StatusCode::InvalidArgument)?;
    ensure!(
        id.to_string() == *raw_id
            && !config.contains_key("views")
            && matches!(view.get("name"), Some(PropertyValue::String(name)) if !name.trim().is_empty() && name.trim().encode_utf16().count() <= 64)
            && matches!(view.get("layout"), Some(PropertyValue::Object(_))),
        invalid_scope()
    );
    let Some(PropertyValue::Bool(published)) = config.get("published") else {
        return Err(invalid_scope());
    };
    Ok(Some(ViewDefinition {
        scope: scope.clone(),
        id,
        published: *published,
    }))
}

enum ViewOperation {
    Edit,
    Delete { web_admin: bool },
}

impl<C: AsClient, A: Send + Sync + CallerAttribution> PostgresStore<C, InTransaction, A> {
    async fn authorize_view(
        &self,
        web_id: WebId,
        scope: &str,
        operation: ViewOperation,
    ) -> Result<(), Report<UpdateError>> {
        let base_url = target_type(scope)?;
        let denied = || {
            Report::new(UpdateError)
                .attach_opaque(StatusCode::PermissionDenied)
                .attach("editing shared views requires permission to update the target type")
        };

        // Layouts follow a type across versions. Check the latest owned version,
        // never a version or web chosen separately by the editor.
        let row = self
            .as_client()
            .query_opt(
                "SELECT ids.version FROM ontology_ids ids
             JOIN entity_types USING (ontology_id)
             JOIN ontology_owned_metadata owned USING (ontology_id)
             JOIN ontology_temporal_metadata tm USING (ontology_id)
             WHERE upper_inf(tm.transaction_time) AND ids.base_url = $1 AND owned.web_id = $2
             ORDER BY ids.version DESC LIMIT 1",
                &[&base_url.as_str(), &web_id],
            )
            .await
            .change_context(UpdateError)?;
        let Some(row) = row else {
            // A deleted or fully archived type has no live policy resource. Only
            // administrators of the owning web can clean up its orphaned views.
            if matches!(operation, ViewOperation::Delete { web_admin: true }) {
                return Ok(());
            }
            return Err(denied());
        };
        let id = VersionedUrl {
            base_url,
            version: row.get(0),
        };
        let allowed = self
            .has_permission_for_entity_types(HasPermissionForEntityTypesParams {
                action: ActionName::UpdateEntityType,
                entity_type_ids: Cow::Borrowed(core::slice::from_ref(&id)),
            })
            .await
            .change_context(UpdateError)?;
        ensure!(allowed.contains(&id), denied());

        Ok(())
    }

    async fn reserve_view_ids(
        &self,
        web_id: WebId,
        scope: &str,
        ids: &BTreeSet<Uuid>,
    ) -> Result<(), Report<UpdateError>> {
        // The lock and count include views the editor cannot read. Concurrent
        // creates and restores must see each other, including at the limit.
        let key = format!("{web_id}/{scope}");
        self.as_client()
            .query_one(
                "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                &[&key],
            )
            .await
            .change_context(UpdateError)?;
        let rows = self
            .as_client()
            .query(
                "SELECT edition.properties -> $3::text -> 'view' ->> 'id'
             FROM entity_temporal_metadata tm
             JOIN entity_editions edition USING (entity_edition_id)
             JOIN entity_is_of_type edge USING (entity_edition_id)
             JOIN ontology_ids typ ON typ.ontology_id = edge.entity_type_ontology_id
             WHERE tm.web_id = $1 AND typ.base_url = $2 AND edge.inheritance_depth = 0
               AND upper_inf(tm.transaction_time) AND upper_inf(tm.decision_time)
               AND NOT edition.archived AND edition.properties -> $3::text ->> $4::text = $5",
                &[&web_id, &VIEW, &CONFIGURATION, &SCOPE, &scope],
            )
            .await
            .change_context(UpdateError)?;
        ensure!(
            rows.len() + ids.len() <= MAX_VIEWS,
            Report::new(UpdateError)
                .attach_opaque(StatusCode::InvalidArgument)
                .attach("a scope cannot contain more than 32 active views")
        );
        for row in rows {
            let raw = row.get::<_, Option<&str>>(0).ok_or_else(invalid_scope)?;
            let id = Uuid::try_parse(raw)
                .change_context(UpdateError)
                .attach_opaque(StatusCode::InvalidArgument)?;
            ensure!(
                !ids.contains(&id),
                Report::new(UpdateError).attach_opaque(StatusCode::AlreadyExists)
            );
        }
        Ok(())
    }

    async fn set_view_publication(
        &self,
        id: EntityUuid,
        published: bool,
    ) -> Result<(), Report<UpdateError>> {
        let name = format!("public-view-entity-{id}");
        let resource = ResourceConstraint::Entity(EntityResourceConstraint::Exact { id });
        let policies = self
            .read_policies_from_database(&PolicyFilter {
                name: Some(name.clone()),
                principal: Some(PrincipalFilter::Unconstrained),
            })
            .await
            .change_context(UpdateError)?;
        // Policy names are not unique. Never touch a different resource, effect,
        // principal or set of actions, even if its policy shares this name.
        let mut granted = false;
        for policy in policies {
            if policy.resource.as_ref() == Some(&resource)
                && policy.effect == Effect::Permit
                && policy.actions == [ActionName::ViewEntity]
            {
                if published && !granted {
                    granted = true;
                } else {
                    self.archive_policy_from_database(policy.id)
                        .await
                        .change_context(UpdateError)?;
                }
            }
        }
        if published && !granted {
            self.insert_policies_into_database([PolicyCreationParams {
                name: Some(name),
                effect: Effect::Permit,
                principal: None,
                actions: vec![ActionName::ViewEntity],
                resource: Some(resource),
            }])
            .await
            .change_context(UpdateError)?;
        }
        Ok(())
    }

    pub(super) async fn authorize_new_views(
        &self,
        entities: &[Entity],
    ) -> Result<(), Report<EntityCreationError>> {
        // Lock scopes in a consistent order across batches. View IDs are stable
        // across template overrides and need not be their backing entity UUIDs.
        let mut scopes = BTreeMap::<(Uuid, String), BTreeMap<Uuid, (EntityId, bool)>>::new();
        for entity in entities {
            if let Some(view) =
                view_definition(entity).change_context(EntityCreationError::InvalidEntities)?
            {
                let id = entity.metadata.record_id.entity_id;
                let group = scopes.entry((id.web_id.into(), view.scope)).or_default();
                ensure!(
                    group.insert(view.id, (id, view.published)).is_none(),
                    Report::new(EntityCreationError::InvalidEntities)
                        .attach_opaque(StatusCode::AlreadyExists)
                );
            }
        }
        for ((web, scope), group) in scopes {
            let web_id = WebId::new(web);
            let ids = group.keys().copied().collect();
            let result = async {
                self.authorize_view(web_id, &scope, ViewOperation::Edit)
                    .await?;
                self.reserve_view_ids(web_id, &scope, &ids).await
            }
            .await;
            result.map_err(|report| {
                let context = match report.downcast_ref::<StatusCode>() {
                    Some(StatusCode::PermissionDenied) => EntityCreationError::CreationForbidden {
                        entity_ids: group.values().map(|(id, _)| *id).collect(),
                    },
                    Some(StatusCode::AlreadyExists | StatusCode::InvalidArgument) => {
                        EntityCreationError::InvalidEntities
                    }
                    _ => EntityCreationError::Store,
                };
                report.change_context(context)
            })?;
            for (id, published) in group.into_values() {
                self.set_view_publication(id.entity_uuid, published)
                    .await
                    .change_context(EntityCreationError::Store)?;
            }
        }
        Ok(())
    }

    pub(super) async fn authorize_view_patch(
        &self,
        previous: Option<&ViewDefinition>,
        was_archived: bool,
        entity: &Entity,
        draft: bool,
        backdated: bool,
    ) -> Result<(), Report<UpdateError>> {
        let next = view_definition(entity)?;
        match (previous, next) {
            (None, None) => Ok(()),
            (Some(before), Some(view)) if before.scope == view.scope && before.id == view.id => {
                ensure!(!draft && !backdated, invalid_scope());
                let id = entity.metadata.record_id.entity_id;
                self.authorize_view(id.web_id, &view.scope, ViewOperation::Edit)
                    .await?;
                if was_archived && !entity.metadata.archived {
                    self.reserve_view_ids(id.web_id, &view.scope, &BTreeSet::from([view.id]))
                        .await?;
                }
                self.set_view_publication(
                    id.entity_uuid,
                    view.published && !entity.metadata.archived,
                )
                .await
            }
            _ => Err(invalid_scope()),
        }
    }

    pub(super) async fn authorize_view_deletion(
        &mut self,
        webs: &[WebId],
        entities: &[EntityUuid],
    ) -> Result<(), Report<UpdateError>> {
        // Reset and account deletion use the HASH system machine. No other
        // machine inherits this exception, and it never applies to writes.
        let system = if let ActorId::Machine(machine) = self.context().actor() {
            self.as_client()
                .query_opt(
                    "SELECT 1 FROM machine_actor WHERE identifier = 'h' AND id = $1",
                    &[&machine],
                )
                .await
                .change_context(UpdateError)?
                .is_some()
        } else {
            false
        };
        let rows = self
            .as_client()
            .query(
                "SELECT DISTINCT tm.web_id, edition.properties -> $3::text ->> $4::text, \
                 tm.entity_uuid
             FROM unnest($1::uuid[], $2::uuid[]) AS targets(web_id, entity_uuid)
             JOIN entity_temporal_metadata tm USING (web_id, entity_uuid)
             JOIN entity_editions edition USING (entity_edition_id)
             JOIN entity_is_of_type edge USING (entity_edition_id)
             JOIN ontology_ids typ ON typ.ontology_id = edge.entity_type_ontology_id
             WHERE typ.base_url = $5 AND edge.inheritance_depth = 0",
                &[&webs, &entities, &CONFIGURATION, &SCOPE, &VIEW],
            )
            .await
            .change_context(UpdateError)?;
        for row in rows {
            if !system {
                let scope = row.get::<_, Option<&str>>(1).ok_or_else(invalid_scope)?;
                let web_id: WebId = row.get(0);
                let web_admin = self
                    .get_actor_group_role(self.context().actor().into(), web_id.into())
                    .await
                    .change_context(UpdateError)?
                    == Some(RoleName::Administrator);
                self.authorize_view(web_id, scope, ViewOperation::Delete { web_admin })
                    .await?;
            }
            self.set_view_publication(row.get(2), false).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::target_type;

    #[test]
    fn scopes_bind_both_view_kinds_to_an_unversioned_type() {
        let base = "https://example.com/types/entity-type/airport/";
        for kind in ["entity", "type"] {
            assert_eq!(
                target_type(&format!("{kind}:{base}"))
                    .expect("valid scope")
                    .as_str(),
                base
            );
        }
        for malformed in [
            base,
            "entity:",
            "type:invalid",
            "type:https://example.com/v/2",
            "other:https://example.com/",
        ] {
            let error = target_type(malformed).expect_err("malformed view scope");
            assert_eq!(
                error.downcast_ref::<hash_status::StatusCode>(),
                Some(&hash_status::StatusCode::InvalidArgument)
            );
        }
    }
}
