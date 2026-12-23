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

    link_types AS (
        SELECT
            l.entity_type AS link_type,
            l.endpoint_type AS left_type,
            r.endpoint_type AS right_type
        FROM mappings AS l
        INNER JOIN mappings AS r USING (model_id, entity_type)
        WHERE l.role = 'left' AND r.role = 'right'
    ),

    objects AS (
        SELECT
            'entity' AS kind,
            entity_type,
            properties
        FROM {{ ref('entities') }}
        UNION ALL
        SELECT
            'link',
            link_type,
            properties
        FROM {{ ref('links') }}
    ),

    assigned AS (
        SELECT DISTINCT
            e.kind,
            e.entity_type,
            p.key,
            json_exists(p.value, '$.value') AS has_value,
            p.value -> 'metadata' ->> 'dataTypeId' AS data_type
        FROM objects AS e, json_each(e.properties, '$.value') AS p
    )

SELECT DISTINCT
    'undeclared entity' AS issue,
    e.entity_type,
    NULL::VARCHAR AS endpoint_type
FROM {{ ref('entities') }} AS e
WHERE NOT EXISTS (
        SELECT 1 FROM mappings AS m
        WHERE m.role = 'identity' AND m.entity_type = e.entity_type
    )

UNION ALL

SELECT DISTINCT
    'undeclared link or endpoints',
    link_type,
    left_type || ' -> ' || right_type
FROM {{ ref('links') }}
ANTI JOIN link_types USING (link_type, left_type, right_type)

UNION ALL

SELECT
    'unresolved endpoint',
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
    'invalid property object',
    kind,
    entity_type
FROM objects
WHERE json_type(properties, '$.value') IS DISTINCT FROM 'OBJECT'

UNION ALL

SELECT
    'unexpected property or data type',
    a.key,
    a.entity_type
FROM assigned AS a
WHERE NOT a.has_value OR NOT EXISTS (
        SELECT 1
        FROM mappings AS m
        LEFT JOIN units AS u ON u.family = m.unit_map
        WHERE a.kind = m.kind AND a.entity_type = m.entity_type
            AND a.key = regexp_replace(m.property_type, 'v/[0-9]+$', '')
            AND a.data_type = coalesce(m.data_type, u.type_id)
    )
