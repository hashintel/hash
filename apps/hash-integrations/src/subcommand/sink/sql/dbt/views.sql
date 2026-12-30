CREATE TEMP VIEW dbt_state AS
SELECT * FROM lake.delivery.entities
UNION ALL
SELECT * FROM lake.delivery.links;

CREATE TEMP VIEW dbt_work AS
SELECT * FROM dbt_state
WHERE status IN ('pending', 'sending', 'retry', 'failed');

CREATE TEMP VIEW dbt_heads AS
SELECT
    entity_uuid,
    starts_with(action, 'upsert_') AS active,
    left_uuid,
    right_uuid,
    watermark
FROM dbt_state
WHERE status = 'delivered';

CREATE TEMP MACRO endpoint_uuid(ENDPOINT) AS (
    CASE WHEN starts_with(endpoint, '00000000-0000-0000-0000-000000000000~')
            THEN substring(endpoint, 38)::UUID
        ELSE error('invalid Gold link endpoint')
    END
);
