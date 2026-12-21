{# Publish the resolved instance from this mandatory test's native manifest. #}
{% set instance = var('hash_instance', project_name) %}
{% if instance is not string or not instance | trim or '::' in instance %}
    {{ exceptions.raise_compiler_error('Expected a nonempty hash_instance without ::') }}
{% endif %}
{{ config(meta={'hash_instance': instance}) }}
-- Compare semantic declarations, not generated SQL or conversion strategies.
-- EXCEPT ALL preserves duplicates, including for models with zero records.
WITH
    declared AS (
        {{ rule_rows(declared_rules()) }}
    ),

    expected AS (
        SELECT
            model_id,
            kind,
            entity_type,
            role,
            property_type,
            endpoint_type,
            inputs,
            data_type,
            unit_map
        FROM declared
    ),

    actual AS (
        SELECT
            model_id,
            kind,
            entity_type,
            role,
            property_type,
            endpoint_type,
            inputs,
            data_type,
            unit_map
        FROM {{ ref('mappings') }}
    )

(
    SELECT * FROM expected
    EXCEPT ALL
    SELECT * FROM actual
)
UNION ALL
(
    SELECT * FROM actual
    EXCEPT ALL
    SELECT * FROM expected
)
