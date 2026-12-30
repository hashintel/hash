WITH
    entities AS (
        SELECT * FROM {{ ref('entities') }}
    ),

    links AS (
        SELECT * FROM {{ ref('links') }}
    ),

    identities AS (
        SELECT
            entity_uuid,
            decision_at
        FROM entities
        UNION ALL
        SELECT
            entity_uuid,
            decision_at
        FROM links
    )

SELECT
    'duplicate or missing Graph UUID' AS issue,
    entity_uuid
FROM identities
GROUP BY entity_uuid
HAVING count(*) > 1 OR entity_uuid IS NULL

UNION ALL

SELECT
    'non-finite or future decision time',
    entity_uuid
FROM identities
WHERE NOT isfinite(decision_at) OR decision_at > current_timestamp

UNION ALL

SELECT
    'invalid entity identity',
    entity_uuid
FROM entities
WHERE coalesce(trim(source_id), '') = '' OR entity_type IS NULL
    OR entity_uuid IS DISTINCT FROM {{ graph_uuid('entity_type', 'source_id') }}

UNION ALL

-- Compare against the actual endpoint rows, not just another rendering of the link.
SELECT
    'invalid link identity or directed endpoints',
    l.entity_uuid
FROM links AS l
LEFT JOIN entities AS src ON src.entity_type = l.left_type AND src.source_id = l.left_id
LEFT JOIN entities AS dst ON dst.entity_type = l.right_type AND dst.source_id = l.right_id
WHERE src.entity_uuid IS NULL OR dst.entity_uuid IS NULL OR l.link_type IS NULL
    OR l.entity_uuid IS DISTINCT FROM {{ link_uuid() }}
    OR l.link_data IS DISTINCT FROM {{ link_data('src.entity_uuid', 'dst.entity_uuid') }}
