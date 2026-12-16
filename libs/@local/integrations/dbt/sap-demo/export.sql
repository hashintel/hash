-- Publish only the tested snapshot pointer and viewer data. The Graph planner
-- reads rows directly from DuckLake, never from the browser's samples.
COPY (
    WITH
        samples AS (
            SELECT
                entity_type AS id,
                count(*) AS n,
                first(e ORDER BY source_id) AS sample
            FROM gold.entities AS e
            GROUP BY entity_type
        ),

        link_samples AS (
            SELECT
                concat_ws('|', link_type, left_type, right_type) AS id,
                count(*) AS n,
                first(l ORDER BY left_id, right_id) AS sample
            FROM gold.links AS l
            GROUP BY link_type, left_type, right_type
        ),

        outputs AS (
            SELECT
                id,
                json_object('count', n, 'sample', sample) AS details
            FROM samples
            UNION ALL
            SELECT
                id,
                json_object('count', n, 'sample', sample)
            FROM link_samples
        )

    SELECT
        (SELECT id FROM ducklake_current_snapshot('sap')) AS version,
        (
            SELECT map_from_entries(list(row(table_name, table_uuid)))
            FROM ducklake_table_info('sap')
            WHERE table_name IN ('entities', 'links')
        ) AS tables,
        (SELECT map_from_entries(list(row(type_id, schema))) FROM gold.ontology) AS types,
        (
            SELECT
                list(m ORDER BY model_id, CASE role WHEN 'identity' THEN 0 WHEN 'left' THEN 1
                    WHEN 'right' THEN 2 ELSE 3
                END, property_type)
            FROM gold.mappings AS m
        ) AS rules,
        (SELECT map_from_entries(list(row(id, details))) FROM outputs) AS samples,
        {
            'ontology':(SELECT count(*) FROM gold.ontology),
            'mappings':(SELECT count(*) FROM gold.mappings),
            'entities':(SELECT count(*) FROM gold.entities),
            'links':(SELECT count(*) FROM gold.links)
        } AS counts
) TO 'work/next.json' (FORMAT json);
