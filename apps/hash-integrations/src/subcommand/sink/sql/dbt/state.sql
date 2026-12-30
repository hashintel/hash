-- One delivered head per UUID, plus each outstanding version in publication order.
-- The sender substitutes delivery.entities or delivery.links for delivery.work.
CREATE TABLE delivery.work (
    generation BIGINT NOT NULL, ordinal BIGINT NOT NULL, operation_id VARCHAR NOT NULL,
    action VARCHAR NOT NULL, entity_uuid UUID NOT NULL, entity_type VARCHAR NOT NULL,
    left_uuid UUID, right_uuid UUID, properties JSON, decision_at TIMESTAMPTZ,
    digest VARCHAR NOT NULL, status VARCHAR NOT NULL, attempts INTEGER NOT NULL,
    due_ms BIGINT, reason VARCHAR, claimed_at TIMESTAMPTZ, imported_at TIMESTAMPTZ NOT NULL,
    edition_id UUID, watermark TIMESTAMPTZ
);
ALTER TABLE delivery.work SET PARTITIONED BY (status); -- noqa: PRS
