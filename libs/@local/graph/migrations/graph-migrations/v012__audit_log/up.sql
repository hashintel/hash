CREATE TYPE audit_actor_type AS ENUM ('user', 'machine');

CREATE TYPE audit_target_kind AS ENUM ('api_token', 'entity', 'user');

CREATE TYPE audit_verb AS ENUM (
    'create', 'update', 'archive', 'unarchive', 'revoke', 'delete', 'purge', 'erase'
);

CREATE TYPE audit_outcome AS ENUM ('success');

-- A reader that pages by `(transaction_id, ordinal)` and stays below
-- `pg_snapshot_xmin(pg_current_snapshot())` never skips a row, because every transaction
-- below that bound has already finished.
CREATE TABLE audit_log (
    transaction_id XID8 NOT NULL DEFAULT pg_current_xact_id(),
    ordinal INTEGER NOT NULL,
    transaction_time TIMESTAMP WITH TIME ZONE NOT NULL,
    event_id UUID NOT NULL,
    web_id UUID,
    actor_type AUDIT_ACTOR_TYPE NOT NULL,
    actor_id UUID NOT NULL,
    target_kind AUDIT_TARGET_KIND NOT NULL,
    verb AUDIT_VERB NOT NULL,
    target_id UUID,
    outcome AUDIT_OUTCOME NOT NULL,
    request_id UUID,
    trace_id BYTEA CHECK (length(trace_id) = 16),
    client_ip INET,
    user_agent TEXT,
    details JSONB NOT NULL,
    PRIMARY KEY (transaction_id, ordinal, transaction_time)
) PARTITION BY RANGE (transaction_time);

CREATE INDEX audit_log_target_kind_idx ON audit_log (target_kind, transaction_id, ordinal);

-- Monthly partitions are created ahead of time, so a row in the default partition means that the
-- partition for its month is missing.
CREATE TABLE audit_log_default PARTITION OF audit_log DEFAULT;

DO $$
DECLARE
    first_month TIMESTAMP := date_trunc('month', now() AT TIME ZONE 'UTC') - INTERVAL '1 month';
    partition_start TIMESTAMP;
BEGIN
    FOR month_offset IN 0..13 LOOP
        partition_start := first_month + make_interval(months => month_offset);
        EXECUTE format(
            'CREATE TABLE %I PARTITION OF audit_log FOR VALUES FROM (%L) TO (%L)',
            'audit_log_' || to_char(partition_start, 'YYYY_MM'),
            to_char(partition_start, 'YYYY-MM-DD') || ' 00:00:00+00',
            to_char(partition_start + INTERVAL '1 month', 'YYYY-MM-DD') || ' 00:00:00+00'
        );
    END LOOP;
END
$$;

-- The position up to which a reader has read the log, as the cursor of the last row it read.
CREATE TABLE audit_log_cursor (
    reader TEXT PRIMARY KEY,
    transaction_id XID8 NOT NULL,
    ordinal INTEGER NOT NULL
);
