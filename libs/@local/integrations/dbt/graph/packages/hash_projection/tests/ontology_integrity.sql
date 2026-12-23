{# Validate declarations even for empty models, then check the materialized rows. #}
{% set checks = projection_contract() %}
WITH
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

    -- Expand in FROM: DuckDB 2.0.1 deduplicates SELECT DISTINCT unnest(...,
    -- recursive := TRUE) on only the first field of each struct.
    required AS (
        SELECT DISTINCT item.*
        FROM unnest(from_json(
                '{{ json_rows(checks.required) }}', '[{"entity_type":"varchar","key":"varchar"}]'
            )) AS t (item)
    ),

    invalid_units AS (
        SELECT DISTINCT item.*
        FROM unnest(from_json(
                '{{ json_rows(checks.invalid_units) }}',
                '[{"entity_type":"varchar","key":"varchar","data_type":"varchar"}]'
            )) AS t (item)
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
        SELECT DISTINCT item.*
        FROM unnest(from_json(
                '{{ json_rows(checks.bounds) }}',
                '[{"entity_type":"varchar","link_type":"varchar","minimum":"bigint","maximum":"bigint"}]'
            )) AS t (item)
    ),

    ancestors AS (
        SELECT DISTINCT item.*
        FROM unnest(from_json(
                '{{ json_rows(checks.ancestors) }}', '[{"link_type":"varchar","ancestor":"varchar"}]'
            )) AS t (item)
    ),

    outgoing AS (
        SELECT
            left_type,
            left_id,
            ancestor,
            count(*) AS total
        FROM {{ ref('links') }}
        INNER JOIN ancestors USING (link_type)
        WHERE ancestor IN (SELECT link_type FROM bounds)
        GROUP BY left_type, left_id, ancestor
    )

SELECT
    'missing required property' AS issue,
    entity_uuid,
    r.key AS constraint_id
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
