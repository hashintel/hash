WITH
    mappings AS (
        SELECT * FROM {{ ref('mappings') }}
    ),

    units AS (
        SELECT
            value ->> 'family' AS family,
            value ->> 'type_id' AS type_id
        FROM json_each('{{ tojson(projection_units()) | replace("'", "''") }}')
    ),

    objects AS (
        SELECT
            entity_type,
            properties
        FROM {{ ref('entities') }}
        UNION ALL
        SELECT
            link_type,
            properties
        FROM {{ ref('links') }}
    ),

    assigned AS (
        SELECT DISTINCT
            e.entity_type,
            p.key,
            p.value -> 'metadata' ->> 'dataTypeId' AS data_type
        FROM objects AS e, json_each(e.properties, '$.value') AS p
    )

SELECT
    'unresolved endpoint' AS issue,
    m.model_id,
    m.endpoint_type
FROM mappings AS m
WHERE m.role IN ('left', 'right') AND NOT EXISTS (
        SELECT 1 FROM mappings AS e
        WHERE e.role = 'identity' AND e.entity_type = m.endpoint_type
    )

UNION ALL

SELECT
    'missing unit mapping',
    m.model_id,
    m.unit_map
FROM mappings AS m
WHERE m.unit_map IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM units AS u
        WHERE u.family = m.unit_map
    )

UNION ALL

SELECT
    'unexpected property or data type',
    a.key,
    a.entity_type
FROM assigned AS a
WHERE NOT EXISTS (
        SELECT 1
        FROM mappings AS m
        LEFT JOIN units AS u ON u.family = m.unit_map
        WHERE a.entity_type = m.entity_type
            AND a.key = regexp_replace(m.property_type, 'v/[0-9]+$', '')
            AND a.data_type = coalesce(m.data_type, u.type_id)
    )
