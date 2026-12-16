WITH
    entities AS (
        SELECT * FROM {{ source('output', 'entities') }}
    ),

    links AS (
        SELECT * FROM {{ source('output', 'links') }}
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

UNION ALL

SELECT
    'missing required property',
    e.entity_type,
    e.source_id
FROM entities AS e
INNER JOIN {{ source('output', 'ontology') }} AS o ON e.entity_type = o.type_id,
    unnest(json_extract_string(o.schema, '$.required[*]')) AS t (property)
WHERE NOT list_contains(json_keys(e.properties, '$.value'), t.property)
