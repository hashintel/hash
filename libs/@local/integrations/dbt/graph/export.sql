-- dbt tested mapping parity. Publish only snapshot details and type references.
COPY (
    SELECT
        (SELECT id FROM ducklake_current_snapshot(current_database())) AS version,
        (
            SELECT map_from_entries(list(row(table_name, table_uuid)))
            FROM ducklake_table_info(current_database())
            WHERE table_name IN ('entities', 'links') AND schema_id = (
                    SELECT schema_id
                    FROM query_table('__ducklake_metadata_' || current_database() || '.main.ducklake_schema')
                    WHERE schema_name = 'gold' AND end_snapshot IS NULL
                )
        ) AS tables,
        (SELECT list(m) FROM gold.mappings AS m) AS rules,
        (
            SELECT list(DISTINCT p.value -> 'metadata' ->> 'dataTypeId')
            FROM (
                SELECT properties FROM gold.entities
                UNION ALL
                SELECT properties FROM gold.links
            ) AS records, json_each(records.properties, '$.value') AS p
        ) AS assigned,
        {
            'mappings':(SELECT count(*) FROM gold.mappings),
            'entities':(SELECT count(*) FROM gold.entities),
            'links':(SELECT count(*) FROM gold.links)
        } AS counts
) TO '.lock/candidate.json' (FORMAT json);
