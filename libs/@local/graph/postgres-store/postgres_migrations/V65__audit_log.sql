CREATE TYPE AUDIT_ACTOR_TYPE AS ENUM ('user', 'machine');

-- A reader that pages by `(transaction_id, ordinal)` and stays below
-- `pg_snapshot_xmin(pg_current_snapshot())` never skips a row, because every transaction
-- below that bound has already finished.
-- `ordinal` comes from one counter per transaction; the primary key cannot enforce its uniqueness.
-- No foreign keys: rows outlive the actors, webs and objects they reference.
CREATE TABLE audit_log (
    transaction_id XID8 NOT NULL DEFAULT pg_current_xact_id(),
    ordinal INTEGER NOT NULL,
    transaction_time TIMESTAMP WITH TIME ZONE NOT NULL,
    event_id UUID NOT NULL,
    web_id UUID,
    actor_type AUDIT_ACTOR_TYPE NOT NULL,
    actor_id UUID NOT NULL,
    target_kind TEXT COLLATE "C" NOT NULL,
    verb TEXT COLLATE "C" NOT NULL,
    target_id UUID,
    succeeded BOOLEAN NOT NULL,
    request_id UUID,
    trace_id BYTEA CHECK (length(trace_id) = 16),
    client_ip INET,
    user_agent TEXT,
    details JSONB NOT NULL,
    PRIMARY KEY (transaction_id, ordinal, transaction_time)
) PARTITION BY RANGE (transaction_time);

CREATE INDEX audit_log_target_kind_idx ON audit_log (target_kind, transaction_id, ordinal);

-- Rows are never changed or deleted. Old months are dropped as whole partitions, which this trigger
-- does not prevent.
CREATE FUNCTION audit_log_reject_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'rows of `audit_log` cannot be changed or deleted';
END
$$;

CREATE TRIGGER audit_log_reject_change BEFORE UPDATE OR DELETE ON audit_log
FOR EACH ROW EXECUTE FUNCTION audit_log_reject_change();

-- `transaction_time` comes from the clock of the writing Graph instance. Rejecting a time more than a
-- day from the database clock lets a reader bound its page by the time of its cursor.
CREATE FUNCTION audit_log_reject_wrong_clock() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.transaction_time NOT BETWEEN clock_timestamp() - INTERVAL '24 hours'
        AND clock_timestamp() + INTERVAL '24 hours' THEN
        RAISE EXCEPTION 'the `transaction_time` % of an `audit_log` row is more than a day from the database clock',
            NEW.transaction_time;
    END IF;
    RETURN NEW;
END
$$;

CREATE TRIGGER audit_log_reject_wrong_clock BEFORE INSERT ON audit_log
FOR EACH ROW EXECUTE FUNCTION audit_log_reject_wrong_clock();

-- Creates the monthly partitions from the current month to twelve months after it that do not
-- exist yet, in UTC. Only the owner of `audit_log` may attach partitions, so the function runs with
-- the rights of its owner. Every role may call it, which is why the caller cannot choose how far
-- ahead it creates partitions. A partition is attached rather than created as a partition, which
-- takes a weaker lock on `audit_log`.
CREATE FUNCTION audit_log_create_partitions() RETURNS VOID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    months_ahead CONSTANT INTEGER := 12;
    first_month TIMESTAMP := date_trunc('month', now() AT TIME ZONE 'UTC');
    partition_start TIMESTAMP;
    partition_name TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('audit_log_create_partitions'));

    FOR month_offset IN 0..months_ahead LOOP
        partition_start := first_month + make_interval(months => month_offset);
        partition_name := 'audit_log_' || to_char(partition_start, 'YYYY_MM');
        CONTINUE WHEN to_regclass(format('public.%I', partition_name)) IS NOT NULL;

        EXECUTE format(
            'CREATE TABLE public.%I (LIKE public.audit_log INCLUDING DEFAULTS INCLUDING CONSTRAINTS)',
            partition_name
        );
        EXECUTE format(
            'ALTER TABLE public.audit_log ATTACH PARTITION public.%I FOR VALUES FROM (%L) TO (%L)',
            partition_name,
            to_char(partition_start, 'YYYY-MM-DD') || ' 00:00:00+00',
            to_char(partition_start + INTERVAL '1 month', 'YYYY-MM-DD') || ' 00:00:00+00'
        );
    END LOOP;
END
$$;

SELECT audit_log_create_partitions();

-- The position up to which a reader has read the log, as the cursor of the last row it read.
CREATE TABLE audit_log_cursor (
    reader TEXT PRIMARY KEY,
    transaction_id XID8 NOT NULL,
    ordinal INTEGER NOT NULL,
    transaction_time TIMESTAMP WITH TIME ZONE NOT NULL
);
