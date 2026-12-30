-- Test fixture for complete Gold snapshots and the fields consumed by the sink.
CREATE SCHEMA IF NOT EXISTS gold;
CREATE SCHEMA IF NOT EXISTS hash_projection;
BEGIN;
CREATE OR REPLACE TABLE gold.entities AS
SELECT
    entity_uuid::VARCHAR AS source_id,
    entity_type,
    properties,
    entity_uuid,
    decision_at
FROM candidate
WHERE action = 'upsert_entity';
CREATE OR REPLACE TABLE gold.links AS
SELECT
    entity_type AS link_type,
    properties,
    entity_uuid,
    json_object(
        'leftEntityId', '00000000-0000-0000-0000-000000000000~' || left_uuid,
        'rightEntityId', '00000000-0000-0000-0000-000000000000~' || right_uuid
    ) AS link_data,
    decision_at
FROM candidate
WHERE action = 'upsert_link';
COMMIT;
SET VARIABLE gold_version = (SELECT id FROM ducklake_current_snapshot('lake'));

CREATE TABLE IF NOT EXISTS hash_projection.publications (
    instance VARCHAR,
    version BIGINT,
    tables STRUCT(entities UUID, links UUID),
    counts STRUCT(entities BIGINT, links BIGINT)
);
INSERT INTO hash_projection.publications
SELECT
    getvariable('instance'),
    getvariable('gold_version'),
    {
        'entities':max(table_uuid) FILTER (WHERE table_name = 'entities'),
        'links':max(table_uuid) FILTER (WHERE table_name = 'links')
    },
    { 'entities':(SELECT count(*) FROM gold.entities), 'links':(SELECT count(*) FROM gold.links) }
FROM ducklake_table_info('lake')
WHERE schema_id = (
        SELECT schema_id FROM __ducklake_metadata_lake.main.ducklake_schema
        WHERE schema_name = 'gold' AND end_snapshot IS NULL
    );
