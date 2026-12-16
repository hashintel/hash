-- Check that every inline SQL mapping is projected exactly where declared.
-- An omitted static ref must not silently drop a mapped output from gold.
WITH
    models AS (
        SELECT
            unique_id,
            name,
            meta ->> '$.hash.kind' AS kind,
            meta ->> '$.hash.entity_type' AS entity_type,
            json_array_length(meta, '$.hash.rules') AS rule_count
        FROM {{ info_schema('models') }}
        WHERE enabled AND package_name = (SELECT project_name FROM {{ info_schema('project') }})
    ),

    projections AS (
        SELECT
            edges.parent_unique_id AS unique_id,
            CASE WHEN models.name = 'projected_entities' THEN 'entity' ELSE 'link' END AS kind
        FROM {{ info_schema('edges') }} AS edges
        INNER JOIN models ON edges.child_unique_id = models.unique_id
        WHERE models.name IN ('projected_entities', 'projected_links')
    )

SELECT models.name AS invalid_output
FROM models
FULL JOIN projections USING (unique_id)
WHERE models.kind IS DISTINCT FROM projections.kind
    OR (projections.kind IS NOT NULL AND (
        coalesce(trim(models.entity_type), '') = ''
        OR coalesce(models.rule_count, 0) < CASE WHEN projections.kind = 'link' THEN 2 ELSE 1 END
    ))
UNION ALL
SELECT 'missing projection: ' || required.kind
FROM (VALUES ('entity'), ('link')) AS required (kind)
ANTI JOIN projections USING (kind)
