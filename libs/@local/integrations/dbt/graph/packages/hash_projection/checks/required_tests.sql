-- The package tests are singular SQL tests. In dbt-oss 2.0.15 their resolved
-- settings live in config, not the generic test metadata columns.
WITH
    required AS (
        SELECT unnest([
            'graph_integrity', 'mapping_integrity', 'mapping_parity', 'ontology_integrity', 'output_schema'
        ]) AS name
    ),

    tests AS (
        SELECT
            name,
            config
        FROM {{ info_schema('data_tests') }}
        WHERE enabled AND package_name = 'hash_projection'
    )

SELECT
    required.name AS mandatory_test,
    CASE
        WHEN tests.name IS NULL THEN 'missing or disabled test'
        WHEN coalesce(upper(config ->> '$.severity'), '') != 'ERROR' THEN 'expected error severity'
        WHEN coalesce(config ->> '$.error_if', '') != '!= 0' THEN 'expected error_if: != 0'
        WHEN coalesce(config ->> '$.fail_calc', '') != 'count(*)' THEN 'expected fail_calc: count(*)'
        WHEN (config ->> '$.limit') IS NOT NULL OR (config ->> '$.where') IS NOT NULL THEN 'remove limit and where'
    END AS issue
FROM required LEFT JOIN tests USING (name)
WHERE issue IS NOT NULL
