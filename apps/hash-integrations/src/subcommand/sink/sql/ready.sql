-- Only disposable DuckDB tables. Rank BEFORE filtering: a failed, sleeping or
-- blocked predecessor must never be overtaken, even across publications.
WITH
    first_per_identity AS (
        SELECT * FROM queue
        QUALIFY row_number() OVER (PARTITION BY entity_uuid ORDER BY generation, ordinal) = 1
    ),

    candidates AS (
        SELECT * FROM first_per_identity
        WHERE status != 'failed' AND (due_ms IS NULL OR due_ms <= epoch_ms(current_timestamp))
    ),

    protected_endpoints AS (
        SELECT
            unnest([left_uuid, right_uuid]) AS endpoint,
            0 AS generation,
            0 AS ordinal
        FROM confirmed
        WHERE active AND left_uuid IS NOT NULL
        UNION ALL
        SELECT
            unnest([left_uuid, right_uuid]) AS endpoint,
            generation,
            ordinal
        FROM first_per_identity
        WHERE action = 'upsert_link'
    ),

    eligible AS (
        SELECT operation_id FROM candidates
        WHERE action IN ('upsert_entity', 'archive_link')
        UNION ALL
        SELECT c.operation_id FROM candidates AS c
        SEMI JOIN confirmed AS l ON c.left_uuid = l.entity_uuid AND l.active AND l.left_uuid IS NULL
        SEMI JOIN confirmed AS r ON c.right_uuid = r.entity_uuid AND r.active AND r.left_uuid IS NULL
        -- Acknowledgement from an old incarnation cannot satisfy a link after
        -- an earlier archive. Conversely, a later link mustn't block that archive.
        ANTI JOIN first_per_identity AS pending_left
            ON c.left_uuid = pending_left.entity_uuid
            AND (pending_left.generation, pending_left.ordinal) < (c.generation, c.ordinal)
        ANTI JOIN first_per_identity AS pending_right
            ON c.right_uuid = pending_right.entity_uuid
            AND (pending_right.generation, pending_right.ordinal) < (c.generation, c.ordinal)
        WHERE c.action = 'upsert_link'
        UNION ALL
        SELECT c.operation_id FROM candidates AS c
        ANTI JOIN protected_endpoints AS p
            ON c.entity_uuid = p.endpoint
            AND (p.generation, p.ordinal) < (c.generation, c.ordinal)
        WHERE c.action = 'archive_entity'
    )

SELECT
    q.operation_id,
    q.entity_uuid,
    q.generation,
    q.ordinal
FROM queue AS q SEMI JOIN eligible USING (operation_id)
ORDER BY q.generation, q.ordinal LIMIT (getvariable('wave_size'))
