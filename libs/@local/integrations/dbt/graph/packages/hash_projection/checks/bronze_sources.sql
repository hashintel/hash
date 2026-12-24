-- Check declared source() edges, not SQL text or a particular staging filename.
WITH
    sources AS (
        SELECT
            unique_id,
            source_name || '.' || name AS source_table,
            schema_name
        FROM {{ info_schema('sources') }}
        WHERE enabled AND package_name = (SELECT project_name FROM {{ info_schema('project') }})
    ),

    projections AS (
        SELECT
            unique_id,
            name
        FROM {{ info_schema('models') }}
        WHERE enabled AND package_name = (SELECT project_name FROM {{ info_schema('project') }})
            AND (json_exists(meta, '$.hash') OR schema_name = 'gold' OR list_contains(tags, 'gold'))
    )

SELECT
    source_table,
    'expected the configured bronze schema, got ' || coalesce(schema_name, '<none>') AS issue
FROM sources
WHERE schema_name IS DISTINCT FROM '{{ env_var("HASH_DBT_BRONZE_SCHEMA", "bronze") | replace("'", "''") }}'
UNION ALL
SELECT
    sources.source_table,
    projections.name || ': read bronze through a staging model'
FROM sources
INNER JOIN {{ info_schema('edges') }} AS edges ON sources.unique_id = edges.parent_unique_id
INNER JOIN projections ON edges.child_unique_id = projections.unique_id
