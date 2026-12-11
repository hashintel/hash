use core::mem::variant_count;
use std::collections::HashSet;

use serde_json::json;
use time::OffsetDateTime;
use type_system::principal::{actor::UserId, actor_group::WebId};
use uuid::Uuid;

use crate::{
    ApiTokenVerb, AuditAction, AuditActionName, AuditActor, AuditContext, AuditEvent, AuditEventId,
    Target, TargetKind, UserVerb, Verb as _,
};

/// The verbs of each kind. The length is the variant count, so a new verb stops compiling here
/// until it is listed.
const API_TOKEN_VERBS: [ApiTokenVerb; variant_count::<ApiTokenVerb>()] =
    [ApiTokenVerb::Create, ApiTokenVerb::Revoke];
const USER_VERBS: [UserVerb; variant_count::<UserVerb>()] = [UserVerb::Delete];

/// Every target kind, listed under the same guard as the verbs.
const TARGET_KINDS: [TargetKind; variant_count::<TargetKind>()] =
    [TargetKind::ApiToken, TargetKind::User];

fn action_names() -> Vec<AuditActionName> {
    API_TOKEN_VERBS
        .map(ApiTokenVerb::name)
        .into_iter()
        .chain(USER_VERBS.map(UserVerb::name))
        .collect()
}

fn is_snake_case(segment: &str) -> bool {
    !segment.is_empty()
        && segment
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
}

#[derive(serde::Serialize, schemars::JsonSchema)]
struct UserDeleted {
    #[serde(skip)]
    user_id: UserId,
    entities_deleted: u32,
}

impl AuditAction for UserDeleted {
    type Target = UserId;

    const VERB: UserVerb = UserVerb::Delete;

    fn target(&self) -> Option<UserId> {
        Some(self.user_id)
    }
}

fn user_deleted_event() -> (UserId, AuditEvent) {
    let user_id = UserId::new(Uuid::from_u128(1));
    let context = AuditContext {
        actor: AuditActor::User(user_id),
        client_ip: None,
        user_agent: None,
        trace_id: None,
    };

    let event = AuditEvent::new(
        context,
        Some(WebId::from(user_id)),
        UserDeleted {
            user_id,
            entities_deleted: 3,
        },
    );

    (user_id, event)
}

#[test]
fn action_names_unchanged() {
    let names = action_names()
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>();

    assert_eq!(
        names,
        ["api_token.create", "api_token.revoke", "user.delete"],
        "a recorded name should never change: add a verb instead of renaming one"
    );
}

#[test]
fn action_names_cover_every_kind() {
    let kinds = action_names()
        .into_iter()
        .map(AuditActionName::kind)
        .collect::<HashSet<_>>();

    assert_eq!(
        kinds.len(),
        variant_count::<AuditActionName>(),
        "the verbs of every kind should be listed in `action_names`"
    );
}

#[test]
fn action_names_unique() {
    let names = action_names()
        .iter()
        .map(ToString::to_string)
        .collect::<Vec<_>>();
    let unique = names.iter().collect::<HashSet<_>>();

    assert_eq!(
        unique.len(),
        names.len(),
        "each action should have a name of its own: {names:?}"
    );
}

#[test]
fn action_names_snake_case() {
    for name in action_names() {
        assert!(
            is_snake_case(name.kind().as_str()) && is_snake_case(name.verb()),
            "the kind and the verb of `{name}` should be snake_case"
        );
    }
}

#[test]
fn action_names_compare_in_const() {
    const {
        assert!(
            AuditActionName::of::<UserDeleted>() == AuditActionName::User(UserVerb::Delete),
            "the name of an action should be comparable in a const context"
        );
    }
}

#[test]
fn target_kinds_unique() {
    let kinds = TARGET_KINDS.map(TargetKind::as_str);
    let unique = kinds.iter().collect::<HashSet<_>>();

    assert_eq!(
        unique.len(),
        kinds.len(),
        "each kind should have a name of its own: {kinds:?}"
    );
}

#[test]
fn target_kinds_snake_case() {
    for kind in TARGET_KINDS.map(TargetKind::as_str) {
        assert!(is_snake_case(kind), "`{kind}` should be snake_case");
    }
}

#[test]
fn event_keeps_action() {
    let (user_id, event) = user_deleted_event();

    assert_eq!(
        event.action_name(),
        AuditActionName::User(UserVerb::Delete),
        "the event should carry the name of its action"
    );
    assert_eq!(
        event.target(),
        Some(Target::from(user_id)),
        "the event should carry the target of its action"
    );
    assert_eq!(
        serde_json::to_value(event.details()).expect("should serialize the details"),
        json!({ "entities_deleted": 3 }),
        "the details should be the serialized fields of the action"
    );
}

#[test]
fn event_debug_shows_action() {
    let (_, event) = user_deleted_event();
    let debug = format!("{event:?}");

    assert!(
        debug.contains("action: user.delete, ")
            && debug.ends_with(", .. }")
            && !debug.contains("entities_deleted"),
        "the debug output should show the name of the action but not its details: {debug}"
    );
}

#[test]
fn event_id_at_time() {
    let time = OffsetDateTime::from_unix_timestamp_nanos(1_795_000_000_123_456_789)
        .expect("should be a valid time");

    let timestamp = Uuid::from(AuditEventId::at(time))
        .get_timestamp()
        .expect("should be a version 7 UUID")
        .to_unix();

    assert_eq!(
        timestamp,
        (1_795_000_000, 123_000_000),
        "the identifier should begin with the time, cut to the millisecond"
    );
}
