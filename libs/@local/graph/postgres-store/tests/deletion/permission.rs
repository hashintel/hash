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
        entity::{
            EntityId,
            id::{DraftId, EntityEditionId, EntityUuid},
        },
        property::{
            Property, PropertyObject, PropertyObjectWithMetadata, PropertyPatchOperation,
            PropertyPath, PropertyWithMetadata,
        },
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
    matching::read_matches,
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

/// A change as a page of the outbox holds it: the event and the edition the change left.
type Change = (EntityOutboxEvent, Option<EntityEditionId>);

/// Returns which of `subscriptions` stay for each of `changes`.
async fn viewable<const N: usize>(
    api: &DatabaseApi<'_>,
    changes: [Change; N],
    subscriptions: &[MatchedSubscription],
) -> [Vec<MatchedSubscription>; N] {
    let mut page = changes.map(|(event, edition_id)| EntityOutboxMatch {
        event,
        edition_id,
        subscriptions: subscriptions.to_vec(),
    });
    api.store
        .retain_viewable_subscriptions(&mut page)
        .await
        .expect("could not check the permissions");
    page.map(|matched| matched.subscriptions)
}

/// The change that left `entity` as it is given, with the times and the edition it has.
const fn creation(entity: &Entity) -> Change {
    (
        created(TransactionId::new(1), 0, entity),
        Some(entity.metadata.record_id.edition_id),
    )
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
        [vec![of_owner.clone()], vec![of_owner.clone()]]
    );

    // The publication ends the draft at its own decision time and is the only change on the page.
    let end_of_draft = EntityOutboxEvent {
        entity_id: draft.metadata.record_id.entity_id,
        ..creation(&published).0
    };
    assert_eq!(
        viewable(
            &api,
            [(end_of_draft, Some(draft.metadata.record_id.edition_id))],
            &subscriptions
        )
        .await,
        [vec![of_owner]]
    );
}

#[tokio::test]
async fn subscription_does_not_stay_for_a_draft_that_its_author_may_not_view() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let entity = create_person(&mut api, alice(), false).await;

    // The owner may view the live entity, and no draft of this id exists for them to view.
    let (event, edition_id) = creation(&entity);
    let event = EntityOutboxEvent {
        entity_id: EntityId {
            draft_id: Some(DraftId::new(Uuid::now_v7())),
            ..event.entity_id
        },
        ..event
    };

    assert_eq!(
        viewable(
            &api,
            [(event, edition_id)],
            &[subscription([api.account_id.into()])]
        )
        .await,
        [vec![]]
    );
}

#[tokio::test]
async fn subscription_stays_for_a_change_at_the_earliest_time_of_the_database() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let entity = create_person(&mut api, alice(), false).await;

    // Midnight of 24 November 4714 BC, which no time lies before.
    let (event, edition_id) = creation(&entity);
    let event = EntityOutboxEvent {
        decision_time: Timestamp::from_unix_timestamp(-210_866_803_200),
        ..event
    };
    let of_owner = subscription([api.account_id.into()]);

    assert_eq!(
        viewable(
            &api,
            [(event, edition_id)],
            core::slice::from_ref(&of_owner)
        )
        .await,
        [vec![of_owner]]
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
    let (event, edition_id) = creation(&entity);
    let event = EntityOutboxEvent {
        transaction_time,
        ..event
    };

    let of_owner = subscription([api.account_id.into()]);

    assert_eq!(
        viewable(
            &api,
            [(event, edition_id)],
            core::slice::from_ref(&of_owner)
        )
        .await,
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

#[tokio::test]
async fn subscription_stays_for_the_changes_its_author_could_view_when_they_were_made() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut web = organization_web(&mut database).await;
    let entity_id = web.shared.metadata.record_id.entity_id;

    let made_private = web
        .api
        .store
        .patch_entity(
            ActorId::User(web.creator),
            PatchEntityParams {
                entity_type_ids: HashSet::from([VersionedUrl::from_str(AGENT_CONVERSATION)
                    .expect("the entity type should be a URL")]),
                ..patch_params(entity_id)
            },
        )
        .await
        .expect("the creator could not change the type of the entity");
    let changed_later = web
        .api
        .store
        .patch_entity(
            ActorId::User(web.creator),
            PatchEntityParams {
                archived: Some(true),
                ..patch_params(entity_id)
            },
        )
        .await
        .expect("the creator could not archive the entity");

    let of_creator = subscription([web.creator.into()]);
    let of_member = subscription([web.member.into()]);
    let both = vec![of_creator.clone(), of_member];

    // The three changes are on one page. The member may view the edition from before the type
    // changed, and that says nothing about the two changes that follow it.
    assert_eq!(
        viewable(
            &web.api,
            [
                creation(&web.shared),
                creation(&made_private),
                creation(&changed_later),
            ],
            &both,
        )
        .await,
        [both.clone(), vec![of_creator.clone()], vec![of_creator]]
    );
}

#[tokio::test]
async fn page_names_the_edition_each_change_left() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut api = seed(&mut database).await;
    let created = create_person(&mut api, alice(), false).await;
    let entity_id = created.metadata.record_id.entity_id;
    let updated = patch(&mut api, replace_properties(&created, bob())).await;
    let purged = create_person(&mut api, alice(), false).await;
    delete(&mut api, purged.metadata.record_id.entity_id, false, PURGE).await;

    let editions: Vec<_> = read_matches(&api, entity_id.web_id)
        .await
        .into_iter()
        .map(|matched| (matched.event.entity_id, matched.edition_id))
        .collect();
    assert_eq!(
        editions,
        [
            (entity_id, Some(created.metadata.record_id.edition_id)),
            (entity_id, Some(updated.metadata.record_id.edition_id)),
            (purged.metadata.record_id.entity_id, None),
            (purged.metadata.record_id.entity_id, None),
        ]
    );
}

/// The patch that replaces the properties of `entity` with `properties`.
fn replace_properties(entity: &Entity, properties: PropertyObject) -> PatchEntityParams {
    PatchEntityParams {
        properties: vec![PropertyPatchOperation::Replace {
            path: PropertyPath::default(),
            property: PropertyWithMetadata::from_parts(Property::Object(properties), None)
                .expect("could not create property with metadata"),
        }],
        ..patch_params(entity.metadata.record_id.entity_id)
    }
}

#[tokio::test]
async fn subscription_names_the_actors_whose_writes_the_matched_edition_follows() {
    let mut database = DatabaseTestWrapper::new().await;
    let mut web = organization_web(&mut database).await;
    let [creator, member, administrator] =
        [web.creator, web.member, web.administrator].map(ActorEntityUuid::from);
    let entity = web.shared.clone();
    let web_id = entity.metadata.record_id.entity_id.web_id;

    // The entity is written like any other and made a subscription afterwards, because the
    // harness has no subscription types.
    web.api
        .store
        .patch_entity(
            ActorId::User(web.member),
            replace_properties(&entity, alice()),
        )
        .await
        .expect("the member could not patch the entity");
    web.api
        .store
        .patch_entity(
            ActorId::User(web.administrator),
            PatchEntityParams {
                draft: Some(true),
                ..patch_params(entity.metadata.record_id.entity_id)
            },
        )
        .await
        .expect("the administrator could not create a draft");
    web.api
        .store
        .patch_entity(
            ActorId::User(web.creator),
            replace_properties(&entity, PropertyObject::empty()),
        )
        .await
        .expect("the creator could not patch the entity");
    create_entity(&mut web.api, web.creator, web_id, ORGANIZATION).await;

    let client = web.api.store.as_client();
    let entity_uuid = entity.metadata.record_id.entity_id.entity_uuid;
    client
        .execute(
            "UPDATE entity_edition_cache
             SET base_urls = base_urls || $2::text
             WHERE entity_edition_id IN (
                 SELECT entity_edition_id FROM entity_temporal_metadata WHERE entity_uuid = $1
             )",
            &[
                &entity_uuid,
                &"https://hash.ai/@h/types/entity-type/graph-subscription/",
            ],
        )
        .await
        .expect("could not make the entity a subscription");
    client
        .execute(
            "UPDATE entity_editions
             SET properties = properties || jsonb_build_object($2::text, 'enabled')
             WHERE entity_edition_id IN (
                 SELECT entity_edition_id FROM entity_temporal_metadata WHERE entity_uuid = $1
             )",
            &[
                &entity_uuid,
                &"https://hash.ai/@h/types/property-type/subscription-status/",
            ],
        )
        .await
        .expect("could not enable the subscription");

    let sorted = |mut authors: Vec<ActorEntityUuid>| {
        authors.sort_unstable_by_key(|&author| Uuid::from(author));
        authors
    };
    // The conversation of the fixture was created before the subscription.
    let conversation = web.conversation.metadata.record_id.entity_id;
    let authors: Vec<_> = read_matches(&web.api, web_id)
        .await
        .into_iter()
        .filter(|matched| matched.event.entity_id != conversation)
        .map(|matched| {
            let [subscription] = matched
                .subscriptions
                .try_into()
                .expect("every change in the web should match the one subscription");
            subscription.author_ids
        })
        .collect();
    assert_eq!(
        authors,
        [
            // The creation of the subscription.
            vec![creator],
            // The patch of the member.
            sorted(vec![creator, member]),
            // The draft of the administrator, which the live edition does not follow.
            sorted(vec![creator, member]),
            // The patch of the creator, which follows the draft.
            sorted(vec![creator, member, administrator]),
            // The creation of another entity.
            sorted(vec![creator, member, administrator]),
        ]
    );
}
