{% macro entities() %}
{{ config(
    materialized='incremental',
    incremental_strategy='merge',
    unique_key=['entity_type', 'source_id'],
    post_hook="delete from {{ this }} as e where not exists (
        select 1 from {{ ref('projected_entities') }} as p
        where p.entity_type = e.entity_type and p.source_id = e.source_id
    )"
) }}

-- The projection is a complete snapshot. DuckLake cannot UPDATE and DELETE
-- in the same MERGE, so reconcile vanished keys in the post-hook.
SELECT
    source_id,
    entity_type,
    properties
FROM {{ ref('projected_entities') }}
-- MERGE can absorb a second copy of an existing row; check before the delta.
QUALIFY count(*) OVER (PARTITION BY entity_type, source_id) = 1 OR error('duplicate projected identity')
    {% if is_incremental() %}
    EXCEPT ALL
    SELECT
        source_id,
        entity_type,
        properties
    FROM {{ this }}
    {% endif %}
{% endmacro %}
