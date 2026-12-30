{{ config(
    materialized='incremental',
    incremental_strategy='append',
    schema='hash_projection',
    full_refresh=false
) }}

-- The sink reads the completed Gold snapshot, which precedes this append.
WITH
    identities AS (
        SELECT
            table_name,
            table_uuid
        FROM ducklake_table_info(current_database())
        WHERE schema_id = (
                SELECT schema_id
                FROM query_table('__ducklake_metadata_' || current_database() || '.main.ducklake_schema')
                WHERE schema_name = 'gold' AND end_snapshot IS NULL
            )
    ),

    endpoints AS (
        SELECT
            entity_type AS link,
            max(endpoint_type) FILTER (WHERE role = 'left') AS source_type,
            max(endpoint_type) FILTER (WHERE role = 'right') AS target_type
        FROM {{ ref('mappings') }}
        WHERE role IN ('left', 'right')
        GROUP BY model_id, entity_type
    ),

    -- Keep declarations from empty models and dynamic units actually assigned to rows.
    data_types AS (
        SELECT data_type FROM {{ ref('mappings') }}
        UNION
        SELECT p.value -> 'metadata' ->> 'dataTypeId' AS data_type
        FROM (
            SELECT properties FROM {{ ref('entities') }}
            UNION ALL
            SELECT properties FROM {{ ref('links') }}
        ) AS records, json_each(records.properties, '$.value') AS p
    )

SELECT
    '{{ integration_instance() | replace("'", "''") }}' AS instance,
    (SELECT id::BIGINT FROM ducklake_current_snapshot(current_database())) AS version,
    {
        'entities':(
            SELECT table_uuid FROM identities
            WHERE table_name = 'entities'
        ),
        'links':(
            SELECT table_uuid FROM identities
            WHERE table_name = 'links'
        )
    } AS tables,
    {
        'entities':(SELECT count(*) FROM {{ ref('entities') }}),
        'links':(SELECT count(*) FROM {{ ref('links') }}),
        'mappings':(SELECT count(*) FROM {{ ref('mappings') }})
    } AS counts,
    {
        'entities':array(
            SELECT DISTINCT entity_type FROM {{ ref('mappings') }}
            WHERE role = 'identity'
            ORDER BY entity_type
        ),
        'links':array(
            SELECT DISTINCT { 'link':link, 'left':source_type, 'right':target_type } FROM endpoints
            ORDER BY 1
        ),
        'properties':array(
            SELECT DISTINCT property_type FROM {{ ref('mappings') }}
            WHERE property_type IS NOT NULL
            ORDER BY property_type
        ),
        'data':array(
            SELECT data_type FROM data_types
            WHERE data_type IS NOT NULL
            ORDER BY data_type
        )
    } AS type_references
