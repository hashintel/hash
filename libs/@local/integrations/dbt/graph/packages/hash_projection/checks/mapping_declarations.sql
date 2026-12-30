-- Identity columns need not have property mappings: node_columns is not a
-- complete list of model outputs. DuckDB binds the column names at build time.
WITH
    mappings AS (
        SELECT
            name,
            meta -> '$.hash' AS mapping,
            meta ->> '$.hash.kind' AS kind
        FROM {{ info_schema('models') }}
        WHERE enabled AND package_name = (SELECT project_name FROM {{ info_schema('project') }})
            AND json_exists(meta, '$.hash')
    ),

    -- An endpoint has the same type and key requirements as an entity.
    declarations AS (
        SELECT
            name AS owner,
            kind,
            mapping
        FROM mappings
        UNION ALL
        SELECT
            name || '.' || side.key,
            'endpoint',
            side.value
        FROM mappings CROSS JOIN json_each(mapping) AS side
        WHERE kind = 'link' AND side.key IN ('left', 'right')
    ),

    fields AS (
        SELECT
            *,
            CASE kind
                WHEN 'entity' THEN ['entity_type', 'identity', 'kind']
                WHEN 'link' THEN ['entity_type', 'kind', 'left', 'right']
                WHEN 'endpoint' THEN ['entity_type', 'identity']
            END AS expected,
            mapping ->> 'entity_type' AS entity_type,
            mapping -> 'identity' AS identity_columns
        FROM declarations
    )

SELECT
    owner,
    CASE
        WHEN expected IS NULL THEN 'expected hash.kind: entity or link'
        ELSE 'expected exactly these mapping fields: ' || expected::VARCHAR
    END AS issue
FROM fields
WHERE expected IS NULL OR list_sort(json_keys(mapping)) IS DISTINCT FROM
    CASE WHEN kind != 'endpoint' AND json_exists(mapping, '$.decision_at')
            THEN list_prepend('decision_at', expected)
        ELSE expected
    END
UNION ALL
SELECT
    owner,
    'expected decision_at to name a column'
FROM fields
WHERE json_exists(mapping, '$.decision_at') AND (
        json_type(mapping, '$.decision_at') != 'VARCHAR' OR regexp_full_match(mapping ->> 'decision_at', '\s*')
    )
UNION ALL
SELECT
    owner,
    'expected a full versioned entity type URL'
FROM fields
WHERE regexp_full_match(entity_type, '{{ versioned_id_pattern("entity") | replace("'", "''") }}') IS NOT TRUE
UNION ALL
SELECT
    owner,
    'expected a nonempty ordered list for identity'
FROM fields
WHERE kind IN ('entity', 'endpoint')
    AND (json_type(identity_columns) IS DISTINCT FROM 'ARRAY' OR json_array_length(identity_columns) = 0)
UNION ALL
SELECT
    owner,
    'invalid or duplicate key column'
FROM fields CROSS JOIN json_each(identity_columns) AS item
WHERE kind IN ('entity', 'endpoint')
GROUP BY owner
HAVING bool_or(item.type != 'VARCHAR' OR regexp_full_match(item.value ->> '$', '\s*'))
    OR count(*) != count(DISTINCT lower(item.value ->> '$'))
UNION ALL
SELECT
    owner,
    'no entity mapping for endpoint type: ' || entity_type
FROM fields AS endpoint
WHERE kind = 'endpoint' AND NOT EXISTS (
        SELECT 1 FROM fields AS entity
        WHERE entity.kind = 'entity' AND entity.entity_type = endpoint.entity_type
    )
