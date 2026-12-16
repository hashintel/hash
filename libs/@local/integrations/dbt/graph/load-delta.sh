# Sourced by run.sh for a complete development snapshot, one Delta directory per table.
shopt -s nullglob
tables=()
for dir in "$HASH_DBT_DELTA"/*/_delta_log; do
  name=${dir%/_delta_log}
  name=${name##*/}
  [[ $name =~ ^[a-z][a-z0-9_]*$ ]] || { echo "Invalid table name: $name" >&2; exit 1; }
  tables+=("$name")
done
[[ ${#tables[@]} -gt 0 ]] || { echo 'No Delta tables found' >&2; exit 1; }
printf -v quoted "'%s'," "${tables[@]}"
if [[ ! -e $HASH_DBT_CATALOG ]]; then
  "${cli[@]}" -c "attach 'ducklake:graph.ducklake' as graph (data_path 's3://hash-integrations/$(openssl rand -hex 16)/');
    call graph.set_option('data_inlining_row_limit', 0);" >/dev/null
fi
{
  echo "load delta;
        select error('Expected a HASH MinIO catalog') from ducklake_settings(current_database())
          where not starts_with(data_path, 's3://hash-integrations/');
        begin; create schema if not exists bronze;
        select error('Incomplete snapshot: ' || table_name) from information_schema.tables
          where table_schema = 'bronze' and table_name not in (${quoted%,});"
  for table in "${tables[@]}"; do
    echo "create or replace table bronze.\"$table\" as
            select *, current_timestamp::varchar as _dlt_load_id,
                   md5('$table:' || row_number() over ()::varchar) as _dlt_id
            from delta_scan(getenv('HASH_DBT_DELTA') || '/$table');"
  done
  echo 'commit;'
} | "${cli[@]}" "ducklake:$HASH_DBT_CATALOG" >/dev/null
