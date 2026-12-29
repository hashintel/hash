//! A shared view controls the presentation of an entity type. Editing the backing
//! entity also requires permission to edit that type, even through generic writes.

use alloc::{borrow::Cow, collections::BTreeMap};

use error_stack::{Report, ResultExt as _, ensure};
use hash_graph_audit::{CallerAttribution, Contextual as _};
use hash_graph_authorization::policies::{action::ActionName, store::PrincipalStore as _};
use hash_graph_store::{
    entity_type::{EntityTypeStore as _, HasPermissionForEntityTypesParams},
    error::{EntityCreationError, UpdateError},
};
use hash_status::StatusCode;
use tokio_postgres::GenericClient as _;
use type_system::{
    knowledge::{Entity, Property, PropertyValue, entity::id::EntityUuid},
    ontology::id::{BaseUrl, VersionedUrl},
    principal::{actor::ActorId, actor_group::WebId, role::RoleName},
};

use crate::store::{AsClient, InTransaction, PostgresStore};

const VIEW: &str = "https://hash.ai/@h/types/entity-type/custom-view/";
const CONFIGURATION: &str = "https://hash.ai/@h/types/property-type/view-configuration/";
const SCOPE: &str = "https://hash.ai/@h/types/property-type/scope-key/";

fn invalid_scope() -> Report<UpdateError> {
    Report::new(UpdateError)
        .attach_opaque(StatusCode::InvalidArgument)
        .attach("a custom view must have a single, immutable target type and scope")
}

fn target_type(scope: &str) -> Result<BaseUrl, Report<UpdateError>> {
    let Some(("type" | "entity", base_url)) = scope.split_once(':') else {
        return Err(invalid_scope());
    };
    BaseUrl::new(base_url.to_owned())
        .change_context(UpdateError)
        .attach_opaque(StatusCode::InvalidArgument)
}

pub(super) fn view_scope(entity: &Entity) -> Result<Option<&str>, Report<UpdateError>> {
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
    Ok(Some(scope))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum ViewOperation {
    Activate,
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

        if operation == ViewOperation::Activate {
            // Serialize first saves and restores. The existence check must see
            // even collections the caller cannot read.
            self.as_client()
                .query_one(
                    "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
                    &[&scope],
                )
                .await
                .change_context(UpdateError)?;
            let existing = self
                .as_client()
                .query_opt(
                    "SELECT 1 FROM entity_temporal_metadata tm
                 JOIN entity_editions edition USING (entity_edition_id)
                 JOIN entity_is_of_type edge USING (entity_edition_id)
                 JOIN ontology_ids typ ON typ.ontology_id = edge.entity_type_ontology_id
                 WHERE tm.web_id = $1 AND typ.base_url = $2 AND edge.inheritance_depth = 0
                   AND upper_inf(tm.transaction_time) AND upper_inf(tm.decision_time)
                   AND NOT edition.archived AND edition.properties -> $3::text ->> $4::text = $5
                 LIMIT 1",
                    &[&web_id, &VIEW, &CONFIGURATION, &SCOPE, &scope],
                )
                .await
                .change_context(UpdateError)?;
            ensure!(
                existing.is_none(),
                Report::new(UpdateError).attach_opaque(StatusCode::AlreadyExists)
            );
        }
        Ok(())
    }

    pub(super) async fn authorize_new_views(
        &self,
        entities: &[Entity],
    ) -> Result<(), Report<EntityCreationError>> {
        // Lock scopes in a stable order and catch duplicates within this batch
        // before the bulk insert makes any of its rows visible.
        let mut scopes = BTreeMap::new();
        for entity in entities {
            if let Some(scope) =
                view_scope(entity).change_context(EntityCreationError::InvalidEntities)?
            {
                let id = entity.metadata.record_id.entity_id;
                ensure!(
                    scopes.insert(scope, id).is_none(),
                    Report::new(EntityCreationError::InvalidEntities)
                        .attach_opaque(StatusCode::AlreadyExists)
                );
            }
        }
        for (scope, id) in scopes {
            self.authorize_view(id.web_id, scope, ViewOperation::Activate)
                .await
                .map_err(|report| {
                    let context = match report.downcast_ref::<StatusCode>() {
                        Some(StatusCode::PermissionDenied) => {
                            EntityCreationError::CreationForbidden {
                                entity_ids: vec![id],
                            }
                        }
                        Some(StatusCode::AlreadyExists | StatusCode::InvalidArgument) => {
                            EntityCreationError::InvalidEntities
                        }
                        _ => EntityCreationError::Store,
                    };
                    report.change_context(context)
                })?;
        }
        Ok(())
    }

    pub(super) async fn authorize_view_patch(
        &self,
        previous: Option<&str>,
        was_archived: bool,
        entity: &Entity,
        draft: bool,
    ) -> Result<(), Report<UpdateError>> {
        let next = view_scope(entity)?;
        ensure!(previous == next, invalid_scope());
        if let Some(scope) = next {
            ensure!(!draft, invalid_scope());
            self.authorize_view(
                entity.metadata.record_id.entity_id.web_id,
                scope,
                if was_archived && !entity.metadata.archived {
                    ViewOperation::Activate
                } else {
                    ViewOperation::Edit
                },
            )
            .await?;
        }
        Ok(())
    }

    pub(super) async fn authorize_view_deletion(
        &mut self,
        webs: &[WebId],
        entities: &[EntityUuid],
    ) -> Result<(), Report<UpdateError>> {
        // Reset and account deletion use the HASH system machine. No other
        // machine inherits this exception, and it never applies to writes.
        if let ActorId::Machine(machine) = self.context().actor()
            && self
                .as_client()
                .query_opt(
                    "SELECT 1 FROM machine_actor WHERE identifier = 'h' AND id = $1",
                    &[&machine],
                )
                .await
                .change_context(UpdateError)?
                .is_some()
        {
            return Ok(());
        }
        let rows = self
            .as_client()
            .query(
                "SELECT DISTINCT tm.web_id, edition.properties -> $3::text ->> $4::text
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
