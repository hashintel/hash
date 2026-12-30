{% macro links() %}
{{ config(
    materialized='incremental',
    incremental_strategy='merge',
    unique_key=['link_type', 'left_type', 'left_id', 'right_type', 'right_id'],
    pre_hook=[
        "alter table if exists {{ this }} add column if not exists entity_uuid uuid",
        "alter table if exists {{ this }} add column if not exists link_data json",
        "alter table if exists {{ this }} add column if not exists decision_at timestamptz"
    ],
    post_hook="delete from {{ this }} as l where not exists (
        select 1 from {{ ref('projected_links') }} as p
        where p.link_type = l.link_type and p.left_type = l.left_type and p.left_id = l.left_id
            and p.right_type = l.right_type and p.right_id = l.right_id
    )"
) }}

SELECT
    left_type,
    left_id,
    right_type,
    right_id,
    link_type,
    properties,
    entity_uuid,
    link_data,
    decision_at
FROM {{ ref('projected_links') }}
QUALIFY count(*) OVER (PARTITION BY link_type, left_type, left_id, right_type, right_id) = 1
    OR error('duplicate projected link')
    {% if is_incremental() %}
    EXCEPT ALL
    SELECT
        left_type,
        left_id,
        right_type,
        right_id,
        link_type,
        properties,
        entity_uuid,
        link_data,
        decision_at
    FROM {{ this }}
    {% endif %}
{% endmacro %}
