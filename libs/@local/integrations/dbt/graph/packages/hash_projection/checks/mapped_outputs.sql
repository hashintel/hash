-- Follow the package's Gold models into the integration's Silver projections.
WITH RECURSIVE
    models AS (
        SELECT * FROM {{ info_schema('models') }}
        WHERE enabled AND package_name IN ((SELECT project_name FROM {{ info_schema('project') }}), 'hash_projection')
    ),

    expected AS (
        SELECT unnest(['entities', 'links', 'mappings']) AS name
    ),

    outputs AS (
        SELECT * FROM models
        WHERE list_contains(tags, 'gold') OR schema_name = 'gold'
    ),

    -- Follow refs from the output boundary, stopping at the first mapped model.
    -- Its own upstream joins need not be projections of the same kind.
    paths AS (
        SELECT
            unique_id,
            CASE WHEN name = 'entities' THEN 'entity' ELSE 'link' END AS kind
        FROM outputs
        WHERE name IN ('entities', 'links')
        UNION
        SELECT
            edges.parent_unique_id,
            paths.kind
        FROM paths
        INNER JOIN models ON paths.unique_id = models.unique_id
        INNER JOIN {{ info_schema('edges') }} AS edges ON paths.unique_id = edges.child_unique_id
        WHERE (models.meta -> '$.hash') IS NULL
    ),

    projections AS (
        SELECT
            models.name,
            models.meta ->> '$.hash.kind' AS declared,
            paths.kind
        FROM models
        LEFT JOIN paths USING (unique_id)
        WHERE (models.meta -> '$.hash') IS NOT NULL
    )

SELECT coalesce(expected.name, outputs.name) AS invalid_output
FROM expected
FULL JOIN outputs USING (name)
WHERE expected.name IS NULL OR outputs.name IS NULL
    OR outputs.package_name != 'hash_projection'
    OR outputs.schema_name IS DISTINCT FROM 'gold'
    OR outputs.identifier IS DISTINCT FROM expected.name
    OR NOT coalesce(list_contains(outputs.tags, 'gold'), FALSE)
    OR outputs.materialized NOT IN ('table', 'incremental')
UNION ALL
SELECT 'expected the shared publication model'
WHERE NOT EXISTS (
        SELECT 1 FROM models
        WHERE package_name = 'hash_projection' AND name = 'publications'
            AND schema_name = 'hash_projection' AND identifier = 'publications'
            AND materialized = 'incremental'
    )
UNION ALL
SELECT name FROM projections
WHERE declared IS DISTINCT FROM kind OR kind IS NULL
UNION ALL
SELECT 'missing entity projection'
WHERE NOT EXISTS (
        SELECT 1 FROM projections
        WHERE kind = 'entity'
    )
