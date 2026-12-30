-- Test the same declarations as --check, even for models with zero records.
WITH
    {{ projection_contract(declared_rules()) }},

    objects AS (
        SELECT
            entity_type,
            entity_uuid,
            source_id,
            properties
        FROM {{ ref('entities') }}
        UNION ALL
        SELECT
            link_type,
            entity_uuid,
            NULL,
            properties
        FROM {{ ref('links') }}
    ),

    invalid_units AS (
        SELECT DISTINCT
            entity_type,
            key,
            candidate AS data_type
        FROM candidates
        WHERE unit_map IS NOT NULL AND compatible IS NOT TRUE
    ),

    assigned AS (
        SELECT
            o.entity_uuid,
            o.entity_type,
            p.key,
            p.value -> 'metadata' ->> 'dataTypeId' AS data_type
        FROM objects AS o, json_each(o.properties, '$.value') AS p
        WHERE o.entity_type IN (SELECT entity_type FROM invalid_units)
    ),

    bounds AS (
        SELECT DISTINCT
            entity_type,
            link_type,
            coalesce((constraint_json ->> 'minItems')::BIGINT, 0) AS minimum,
            (constraint_json ->> 'maxItems')::BIGINT AS maximum
        FROM permissions
        WHERE minimum > 0 OR maximum IS NOT NULL
    ),

    outgoing AS (
        SELECT
            l.left_type,
            l.left_id,
            a.ancestor,
            count(*) AS total
        FROM {{ ref('links') }} AS l
        INNER JOIN ancestors AS a ON a.entity_type = l.link_type
        WHERE a.ancestor IN (SELECT link_type FROM bounds)
        GROUP BY l.left_type, l.left_id, a.ancestor
    )

SELECT
    issue,
    NULL::UUID AS entity_uuid,
    NULL::VARCHAR AS constraint_id
FROM violations

UNION ALL

SELECT
    'missing required property',
    entity_uuid,
    r.key
FROM objects
INNER JOIN required AS r USING (entity_type)
WHERE NOT coalesce(list_contains(json_keys(properties, '$.value'), r.key), FALSE)

UNION ALL

SELECT
    'incompatible unit',
    entity_uuid,
    data_type
FROM assigned
INNER JOIN invalid_units USING (entity_type, key, data_type)

UNION ALL

SELECT
    'outgoing link cardinality',
    o.entity_uuid,
    b.link_type
FROM objects AS o
INNER JOIN bounds AS b USING (entity_type)
LEFT JOIN outgoing AS l ON l.left_type = o.entity_type AND l.left_id = o.source_id AND l.ancestor = b.link_type
WHERE coalesce(l.total, 0) < b.minimum OR l.total > b.maximum
