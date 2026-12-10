use bytes::Bytes;
use error_stack::{Report, ResultExt as _};
use hash_graph_temporal_versioning::{DecisionTime, Timestamp};
use hash_queue::queues::webhook_delivery::{EntityEventType, WebhookEvent};
use serde::Serialize;
use type_system::knowledge::entity::EntityId;

/// The body of a delivery, as the `Webhook Subscription` type describes it: the event type, the
/// time of the change, and the entity's ID.
#[derive(Serialize)]
struct Payload<'event> {
    #[serde(rename = "type")]
    event_type: EntityEventType,
    timestamp: &'event Timestamp<DecisionTime>,
    data: Data,
}

#[derive(Serialize)]
struct Data {
    id: EntityId,
}

/// Why the body of a delivery could not be written.
#[derive(Debug, derive_more::Display, derive_more::Error)]
#[display("the change cannot be written as the JSON body of a delivery")]
pub(crate) struct PayloadError;

/// The JSON body of a delivery of `event`.
///
/// # Errors
///
/// Returns [`PayloadError`] if the change cannot be written as JSON, such as when its time has a
/// year that RFC 3339 cannot hold.
pub(crate) fn to_bytes(event: &WebhookEvent) -> Result<Bytes, Report<PayloadError>> {
    let payload = Payload {
        event_type: event.event_type,
        timestamp: &event.decision_time,
        data: Data {
            id: event.entity_id,
        },
    };
    serde_json::to_vec(&payload)
        .map(Bytes::from)
        .change_context(PayloadError)
}

#[cfg(test)]
mod tests {
    use hash_graph_temporal_versioning::Timestamp;
    use hash_queue::queues::webhook_delivery::{EntityEventType, WebhookEvent};
    use rstest::rstest;
    use type_system::{
        knowledge::entity::{EntityId, id::EntityUuid},
        principal::actor_group::WebId,
    };
    use uuid::Uuid;

    use super::to_bytes;

    #[rstest]
    #[case::created(EntityEventType::Created, "entity.created")]
    #[case::updated(EntityEventType::Updated, "entity.updated")]
    #[case::archived(EntityEventType::Archived, "entity.archived")]
    #[case::unarchived(EntityEventType::Unarchived, "entity.unarchived")]
    #[case::purged(EntityEventType::Purged, "entity.purged")]
    #[case::erased(EntityEventType::Erased, "entity.erased")]
    fn to_bytes_matches_subscription_contract(
        #[case] event_type: EntityEventType,
        #[case] type_name: &str,
    ) {
        let event = WebhookEvent {
            event_type,
            entity_id: EntityId {
                web_id: WebId::new(Uuid::from_u128(0x0198_C0A4_4BD1_7D3C_9A52_6A6F_3D1B_2C4E)),
                entity_uuid: EntityUuid::new(Uuid::from_u128(
                    0x0198_C0A4_4BD1_7D3C_9A52_6A6F_3D1B_2C4F,
                )),
                draft_id: None,
            },
            decision_time: serde_json::from_str::<Timestamp<_>>(r#""2026-12-02T12:00:00Z""#)
                .expect("the timestamp should parse"),
        };

        assert_eq!(
            str::from_utf8(&to_bytes(&event).expect("the payload should be written"))
                .expect("the payload should be UTF-8"),
            format!(
                r#"{{"type":"{type_name}","timestamp":"2026-12-02T12:00:00.000000000Z","data":{{"id":"0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4e~0198c0a4-4bd1-7d3c-9a52-6a6f3d1b2c4f"}}}}"#
            ),
            "the payload should be the one the `Webhook Subscription` type describes"
        );
    }

    #[test]
    fn to_bytes_rejects_time_out_of_rfc_3339() {
        let event = WebhookEvent {
            event_type: EntityEventType::Created,
            entity_id: EntityId {
                web_id: WebId::new(Uuid::from_u128(1)),
                entity_uuid: EntityUuid::new(Uuid::from_u128(2)),
                draft_id: None,
            },
            decision_time: serde_json::from_str::<Timestamp<_>>(r#""-000001-01-01T00:00:00Z""#)
                .expect("a negative year should parse"),
        };

        let _report =
            to_bytes(&event).expect_err("a time that RFC 3339 cannot hold should not be written");
    }
}
