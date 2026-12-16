WITH
    mappings AS (
        SELECT * FROM {{ source('output', 'mappings') }}
    ),

    ontology AS (
        SELECT * FROM {{ source('output', 'ontology') }}
    ),

    objects AS (
        SELECT
            entity_type,
            properties
        FROM {{ source('output', 'entities') }}
        UNION ALL
        SELECT
            link_type,
            properties
        FROM {{ source('output', 'links') }}
    ),

    assigned AS (
        SELECT DISTINCT
            e.entity_type,
            p.key,
            p.value -> 'metadata' ->> 'dataTypeId' AS data_type
        FROM objects AS e, json_each(e.properties, '$.value') AS p
    )

SELECT
    'missing ontology definition' AS issue,
    m.model_id,
    m.entity_type
FROM mappings AS m
WHERE NOT EXISTS (
        SELECT 1 FROM ontology
        WHERE type_id = m.entity_type AND kind = 'entityType'
    )
    OR (m.role = 'property' AND NOT EXISTS (
        SELECT 1 FROM ontology
        WHERE type_id = m.property_type AND kind = 'propertyType'
    ))

UNION ALL

SELECT
    'unknown source field',
    m.model_id,
    f.field
FROM mappings AS m, unnest(m.source_fields) AS f (field)
WHERE NOT EXISTS (
        SELECT 1 FROM information_schema.columns AS c
        WHERE c.table_schema = 'bronze'
            AND lower(c.table_name || '.' || c.column_name) = lower(f.field)
    )

UNION ALL

SELECT
    'invalid ontology identity',
    kind,
    type_id
FROM ontology
GROUP BY kind, type_id
HAVING count(*) != 1 OR type_id IS NULL OR kind NOT IN ('entityType', 'dataType', 'propertyType')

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
    'unexpected property or data type',
    a.key,
    a.entity_type
FROM assigned AS a
WHERE NOT EXISTS (
        SELECT 1
        FROM mappings AS m
        INNER JOIN ontology AS o ON o.type_id = m.property_type
        INNER JOIN ontology AS d ON d.type_id = a.data_type AND d.kind = 'dataType'
        WHERE a.entity_type = m.entity_type
            AND a.key = regexp_replace(m.property_type, 'v/[0-9]+$', '')
            AND list_contains(json_extract_string(o.schema, '$.oneOf[*]."$ref"'), a.data_type)
    )
