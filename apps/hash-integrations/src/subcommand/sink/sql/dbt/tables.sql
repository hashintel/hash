SELECT
    max(t.table_uuid) FILTER (WHERE t.table_name = 'entities')::VARCHAR AS entities,
    max(t.table_uuid) FILTER (WHERE t.table_name = 'links')::VARCHAR AS links
FROM query_table('__ducklake_metadata_' || current_database() || '.main.ducklake_table') AS t
INNER JOIN query_table('__ducklake_metadata_' || current_database() || '.main.ducklake_schema') AS s
    USING (schema_id)
WHERE
    s.schema_name = 'gold'
    AND s.begin_snapshot <= $1 AND (s.end_snapshot IS NULL OR s.end_snapshot > $1)
    AND t.begin_snapshot <= $1 AND (t.end_snapshot IS NULL OR t.end_snapshot > $1)
