-- Read the two tables at exactly the same published version, even after a failed rebuild.
CREATE OR REPLACE TEMP TABLE projection AS
SELECT
    'upsert_entity' AS action,
    entity_uuid,
    entity_type,
    NULL::UUID AS left_uuid,
    NULL::UUID AS right_uuid,
    properties,
    decision_at
FROM gold.entities AT (VERSION => getvariable('next_generation')) -- noqa: PRS, AL01, CP02
UNION ALL -- noqa: PRS
SELECT
    'upsert_link',
    entity_uuid,
    link_type,
    endpoint_uuid(link_data ->> 'leftEntityId'),
    endpoint_uuid(link_data ->> 'rightEntityId'),
    properties,
    decision_at
FROM gold.links AT (VERSION => getvariable('next_generation'));

SELECT CASE WHEN count(*) = 1 THEN TRUE ELSE error('missing or corrupt dbt publication') END
FROM input_publications AS p CROSS JOIN published_tables AS t
CROSS JOIN (
    SELECT
        count(*) FILTER (WHERE action = 'upsert_entity') AS entities,
        count(*) FILTER (WHERE action = 'upsert_link') AS links,
        count(DISTINCT entity_uuid) AS identities,
        count(*) FILTER (
            WHERE entity_type IS NULL OR properties IS NULL
            OR NOT isfinite(decision_at) OR decision_at > current_timestamp
        ) AS invalid
    FROM projection
) AS actual
WHERE p.generation = getvariable('next_generation') AND p.instance = getvariable('instance')
    AND p.tables.entities = t.entities::UUID AND p.tables.links = t.links::UUID
    AND p.counts.entities = actual.entities AND p.counts.links = actual.links
    AND actual.identities = actual.entities + actual.links AND actual.invalid = 0;

-- Compare against the latest desired version, including work still waiting for Graph.
-- This preserves A -> B -> A while B is blocked and skips repeated copies of B.
CREATE OR REPLACE TEMP TABLE incoming AS
WITH
    previous AS (
        SELECT
            action,
            entity_uuid,
            entity_type,
            left_uuid,
            right_uuid,
            digest
        FROM dbt_state
        QUALIFY row_number() OVER (PARTITION BY entity_uuid ORDER BY generation DESC) = 1
    ),

    desired AS (
        SELECT
            *,
            sha256(to_json(row(
                action, entity_type, left_uuid, right_uuid, properties::VARCHAR, epoch_us(decision_at)
            ))::VARCHAR) AS digest
        FROM projection
    ),

    changes AS (
        SELECT
            coalesce(d.action, replace(p.action, 'upsert_', 'archive_')) AS action,
            coalesce(d.entity_uuid, p.entity_uuid) AS entity_uuid,
            coalesce(d.entity_type, p.entity_type) AS entity_type,
            CASE WHEN d.entity_uuid IS NULL THEN p.left_uuid ELSE d.left_uuid END AS left_uuid,
            CASE WHEN d.entity_uuid IS NULL THEN p.right_uuid ELSE d.right_uuid END AS right_uuid,
            coalesce(d.properties, json_object('value', json_object())) AS properties,
            d.decision_at,
            coalesce(d.digest, 'archived') AS digest
        FROM desired AS d FULL JOIN previous AS p USING (entity_uuid)
        WHERE coalesce(d.digest, 'archived') IS DISTINCT FROM p.digest
    )

SELECT
    getvariable('next_generation') AS generation,
    CASE WHEN action IN ('upsert_entity', 'archive_link') THEN 1 ELSE 2 END AS ordinal,
    operation_key(getvariable('instance'), getvariable('next_generation'), entity_uuid) AS operation_id,
    *
FROM changes;
DROP TABLE projection;

SELECT error('Gold rows disappeared; verify the complete projection before using --archive-missing')
FROM incoming
WHERE starts_with(action, 'archive_') AND NOT getvariable('archive_missing') LIMIT 1;

INSERT INTO delivery.entities BY NAME
SELECT
    *,
    'pending' AS status,
    0 AS attempts,
    current_timestamp AS imported_at
FROM incoming
WHERE left_uuid IS NULL;
INSERT INTO delivery.links BY NAME
SELECT
    *,
    'pending' AS status,
    0 AS attempts,
    current_timestamp AS imported_at
FROM incoming
WHERE left_uuid IS NOT NULL;
COMMIT;
