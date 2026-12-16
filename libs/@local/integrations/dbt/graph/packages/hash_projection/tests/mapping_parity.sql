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
