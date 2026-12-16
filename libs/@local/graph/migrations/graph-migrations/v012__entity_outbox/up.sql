CREATE TYPE ENTITY_CHANGE_KIND AS ENUM (
    'created', 'updated', 'archived', 'unarchived', 'purged', 'erased'
);

-- A reader that pages by `(transaction_id, ordinal)` and stays below
-- `pg_snapshot_xmin(pg_current_snapshot())` never skips a row, because every transaction
-- below that bound has already finished.
CREATE TABLE entity_outbox (
    transaction_id XID8 NOT NULL DEFAULT pg_current_xact_id(),
    ordinal INTEGER NOT NULL,
    change_kind ENTITY_CHANGE_KIND NOT NULL,
    actor_id UUID NOT NULL,
    web_id UUID NOT NULL,
    entity_uuid UUID NOT NULL,
    draft_id UUID,
    transaction_time TIMESTAMP WITH TIME ZONE NOT NULL,
    decision_time TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (transaction_id, ordinal)
);

CREATE INDEX entity_outbox_transaction_time_idx ON entity_outbox (transaction_time);

CREATE INDEX entity_outbox_entity_idx ON entity_outbox (web_id, entity_uuid);

-- The position up to which a relay has published the outbox, as the cursor of the last event it
-- published.
CREATE TABLE entity_outbox_cursor (
    relay TEXT PRIMARY KEY,
    transaction_id XID8 NOT NULL,
    ordinal INTEGER NOT NULL
);
