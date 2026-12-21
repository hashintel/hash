WITH
    entities AS (
        SELECT * FROM {{ ref('entities') }}
    ),

    links AS (
        SELECT * FROM {{ ref('links') }}
    ),

    endpoints AS (
        SELECT
            left_type AS entity_type,
            left_id AS source_id
        FROM links
        UNION
        SELECT
            right_type,
            right_id
        FROM links
    )

SELECT
    'invalid identity' AS issue,
    entity_type,
    source_id
FROM entities
GROUP BY entity_type, source_id
HAVING count(*) > 1 OR coalesce(trim(source_id), '') = '' OR entity_type IS NULL

UNION ALL

SELECT
    'duplicate link',
    link_type,
    left_id
FROM links
GROUP BY link_type, left_type, left_id, right_type, right_id
HAVING count(*) > 1 OR link_type IS NULL

UNION ALL

SELECT
    'missing endpoint',
    entity_type,
    source_id
FROM endpoints
ANTI JOIN entities USING (entity_type, source_id)
