//! Tests for which of the subscriptions an outbox event matches stay: those whose authors may all
//! view the changed entity.
//!
//! The matched subscriptions are built by hand, because the check reads nothing of a subscription
//! but its authors.

use core::str::FromStr as _;
use std::collections::HashSet;

use hash_graph_authorization::policies::store::{CreateWebParameter, PrincipalStore as _};
use hash_graph_postgres_store::store::{
    AsClient as _, EntityOutboxEvent, EntityOutboxMatch, MatchedSubscription, TransactionId,
};
use hash_graph_store::entity::{CreateEntityParams, EntityStore as _, PatchEntityParams};
use hash_graph_temporal_versioning::Timestamp;
use hash_graph_test_data::{data_type, entity_type, property_type};
use pretty_assertions::assert_eq;
use type_system::{
    knowledge::{
        Entity,
        entity::id::EntityUuid,
        property::{PropertyObject, PropertyObjectWithMetadata},
    },
    ontology::VersionedUrl,
    principal::{
        actor::{ActorEntityUuid, ActorId, UserId},
        actor_group::{ActorGroupId, WebId},
        role::RoleName,
    },
};
use uuid::Uuid;

use crate::{
    DatabaseApi, DatabaseTestWrapper, alice, bob, create_person, create_second_user,
    outbox::{PURGE, created, delete, patch, patch_params},
    provenance, seed,
};

const AGENT_CONVERSATION: &str = "https://hash.ai/@h/types/entity-type/agent-conversation/v/1";
const ORGANIZATION: &str = "https://blockprotocol.org/@alice/types/entity-type/organization/v/1";

/// A subscription that `author_ids` wrote and that matches every change.
fn subscription<const N: usize>(author_ids: [ActorEntityUuid; N]) -> MatchedSubscription {
    MatchedSubscription {
        entity_uuid: EntityUuid::new(Uuid::now_v7()),
        author_ids: author_ids.to_vec(),
        entity_type_base_urls: Vec::new(),
        properties: PropertyObject::empty(),
    }
}

/// Returns which of `subscriptions` stay for each of `events`.
async fn viewable<const N: usize>(
    api: &DatabaseApi<'_>,
    events: [EntityOutboxEvent; N],
    subscriptions: &[MatchedSubscription],
) -> [Vec<MatchedSubscription>; N] {
    let mut page = events.map(|event| EntityOutboxMatch {
        event,
        subscriptions: subscriptions.to_vec(),
    });
    api.store
        .retain_viewable_subscriptions(&mut page)
        .await
        .expect("could not check the permissions");
    page.map(|matched| matched.subscriptions)
}

/// The event that the creation of `entity` recorded.
const fn creation(entity: &Entity) -> EntityOutboxEvent {
    created(TransactionId::new(1), 0, entity)
}

#[tokio::test]
async fn subscription_stays_only_if_its_author_may_view_the_entity() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let entity = create_person(&mut api, alice(), false).await;
    let stranger = create_second_user(&mut api).await;

    let of_owner = subscription([api.account_id.into()]);
    let of_stranger = subscription([stranger.into()]);
    let of_unknown_actor = subscription([ActorEntityUuid::new(Uuid::now_v7())]);
    let of_nobody = subscription([]);

    assert_eq!(
        viewable(
            &api,
            [creation(&entity)],
            &[of_owner.clone(), of_stranger, of_unknown_actor, of_nobody],
        )
        .await,
        [vec![of_owner]]
    );
}

#[tokio::test]
async fn subscription_stays_for_an_archived_entity_and_not_for_a_purged_one() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let archived = create_person(&mut api, alice(), false).await;
    let purged = create_person(&mut api, bob(), false).await;
    patch(
        &mut api,
        PatchEntityParams {
            archived: Some(true),
            ..patch_params(archived.metadata.record_id.entity_id)
        },
    )
    .await;
    delete(&mut api, purged.metadata.record_id.entity_id, false, PURGE).await;

    let of_owner = subscription([api.account_id.into()]);

    assert_eq!(
        viewable(
            &api,
            [creation(&archived), creation(&purged)],
            core::slice::from_ref(&of_owner),
        )
        .await,
        [vec![of_owner], vec![]]
    );
}

#[tokio::test]
async fn subscription_stays_for_a_draft_and_for_the_entity_it_was_published_as() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let draft = create_person(&mut api, alice(), true).await;
    let stranger = create_second_user(&mut api).await;

    let of_owner = subscription([api.account_id.into()]);
    let subscriptions = [of_owner.clone(), subscription([stranger.into()])];

    assert_eq!(
        viewable(&api, [creation(&draft)], &subscriptions).await,
        [vec![of_owner.clone()]]
    );

    let published = patch(
        &mut api,
        PatchEntityParams {
            draft: Some(false),
            ..patch_params(draft.metadata.record_id.entity_id)
        },
    )
    .await;

    assert_eq!(
        viewable(
            &api,
            [creation(&draft), creation(&published)],
            &subscriptions
        )
        .await,
        [vec![of_owner.clone()], vec![of_owner]]
    );
}

#[tokio::test]
async fn subscription_stays_for_an_entity_newer_than_the_clock_of_this_process() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let entity = create_person(&mut api, alice(), false).await;

    // The database stamped the entity an hour after what this process takes for the present.
    let transaction_time: Timestamp<_> = api
        .store
        .as_client()
        .query_one(
            "UPDATE entity_temporal_metadata
             SET transaction_time = tstzrange(now() + interval '1 hour', NULL, '[)')
             WHERE entity_uuid = $1
             RETURNING lower(transaction_time)",
            &[&entity.metadata.record_id.entity_id.entity_uuid],
        )
        .await
        .expect("could not move the transaction time of the entity")
        .get(0);
    let event = EntityOutboxEvent {
        transaction_time,
        ..creation(&entity)
    };

    let of_owner = subscription([api.account_id.into()]);

    assert_eq!(
        viewable(&api, [event], core::slice::from_ref(&of_owner)).await,
        [vec![of_owner]]
    );
}

/// A web with three users in it, and one entity that default policies keep private to its
/// creator beside one that the whole web may view.
struct OrganizationWeb<'pool> {
    api: DatabaseApi<'pool>,
    creator: UserId,
    member: UserId,
    administrator: UserId,
    conversation: Entity,
    shared: Entity,
}

async fn create_entity(
    api: &mut DatabaseApi<'_>,
    creator: UserId,
    web_id: WebId,
    entity_type: &str,
) -> Entity {
    api.store
        .create_entity(
            ActorId::User(creator),
            CreateEntityParams {
                web_id,
                entity_uuid: None,
                decision_time: None,
                entity_type_ids: HashSet::from([
                    VersionedUrl::from_str(entity_type).expect("the entity type should be a URL")
                ]),
                properties: PropertyObjectWithMetadata::from_parts(PropertyObject::empty(), None)
                    .expect("could not build the properties"),
                confidence: None,
                link_data: None,
                draft: false,
                policies: Vec::new(),
                provenance: provenance(),
                read_only: false,
            },
        )
        .await
        .expect("could not create the entity")
}

async fn organization_web(database: &mut DatabaseTestWrapper) -> OrganizationWeb<'_> {
    let mut api = database
        .seed(
            [data_type::VALUE_V1, data_type::TEXT_V1],
            [property_type::NAME_V1],
            [
                entity_type::LINK_V1,
                entity_type::link::HAS_AGENT_CONVERSATION_FOCUS_V1,
                entity_type::ORGANIZATION_V1,
                entity_type::AGENT_CONVERSATION_V1,
            ],
        )
        .await
        .expect("could not seed the database");

    let system_machine = api
        .store
        .get_or_create_system_machine("h")
        .await
        .expect("could not get the system machine");
    let creator = api
        .store
        .create_user(None)
        .await
        .expect("could not create the creator");
    let member = api
        .store
        .create_user(None)
        .await
        .expect("could not create the member");
    let administrator = api
        .store
        .create_user(None)
        .await
        .expect("could not create the administrator");
    let web_id = api
        .store
        .create_web(
            system_machine.into(),
            CreateWebParameter {
                id: None,
                administrator: Some(ActorId::User(administrator)),
                shortname: None,
                is_actor_web: false,
            },
        )
        .await
        .expect("could not create the web")
        .web_id;
    let member_role = api
        .store
        .get_role(ActorGroupId::Web(web_id), RoleName::Member)
        .await
        .expect("could not read the member role")
        .expect("the web should have a member role")
        .id();
    for user in [creator, member] {
        api.store
            .assign_role_by_id(ActorId::User(user), member_role)
            .await
            .expect("could not assign the member role");
    }

    let conversation = create_entity(&mut api, creator, web_id, AGENT_CONVERSATION).await;
    let shared = create_entity(&mut api, creator, web_id, ORGANIZATION).await;

    OrganizationWeb {
        api,
        creator,
        member,
        administrator,
        conversation,
        shared,
    }
}

#[tokio::test]
async fn subscription_stays_for_a_private_entity_only_if_its_creator_alone_wrote_it() {
    let mut database = DatabaseTestWrapper::new().await;
    let web = organization_web(&mut database).await;
    let [creator, member, administrator] =
        [web.creator, web.member, web.administrator].map(ActorEntityUuid::from);

    let of_creator = subscription([creator]);
    let subscriptions = [
        of_creator.clone(),
        subscription([member]),
        subscription([administrator]),
        subscription([creator, member]),
        subscription([administrator, creator]),
    ];

    assert_eq!(
        viewable(
            &web.api,
            [creation(&web.conversation), creation(&web.shared)],
            &subscriptions,
        )
        .await,
        [vec![of_creator], subscriptions.to_vec()]
    );
}
