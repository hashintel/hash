-- Validate the actual tables, including when a projection has no records.
-- depends_on: {{ ref('entities') }}
-- depends_on: {{ ref('links') }}
-- depends_on: {{ ref('mappings') }}
WITH
    expected AS (
        SELECT
            table_name,
            unnest(names) AS column_name,
            unnest(types) AS data_type
        FROM (
            VALUES
            (
                'entities', ['source_id', 'entity_type', 'properties', 'entity_uuid', 'decision_at'],
                ['VARCHAR', 'VARCHAR', 'JSON', 'UUID', 'TIMESTAMP WITH TIME ZONE']
            ),
            (
                'links',
                [
                    'left_type', 'left_id', 'right_type', 'right_id',
                    'link_type', 'properties', 'entity_uuid', 'link_data', 'decision_at'
                ],
                [
                    'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR',
                    'JSON', 'UUID', 'JSON', 'TIMESTAMP WITH TIME ZONE'
                ]
            ),
            ('mappings', [
                'model_id', 'kind', 'entity_type', 'role', 'property_type', 'endpoint_type',
                'inputs', 'transformation', 'data_type', 'unit_map', 'value_sql', 'data_type_sql'
            ],
            [
                'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR',
                'VARCHAR[]', 'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR', 'VARCHAR'
            ])
        ) AS contract (table_name, names, types)
    ),

    actual AS (
        SELECT
            table_name,
            column_name,
            data_type
        FROM information_schema.columns
        WHERE table_catalog = current_database() AND table_schema = 'gold'
            AND table_name IN ('entities', 'links', 'mappings')
    )

SELECT
    table_name,
    column_name,
    expected.data_type AS expected_type,
    actual.data_type AS actual_type
FROM expected
FULL JOIN actual USING (table_name, column_name)
WHERE expected.data_type IS DISTINCT FROM actual.data_type
