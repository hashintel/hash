#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p work
mkdir work/.lock 2>/dev/null || { echo 'Another SAP demo is running (work/.lock)' >&2; exit 1; }
trap 'rmdir work/.lock' EXIT

lake() { duckdb -no-agent -bail 'ducklake:work/sap.ducklake' "$@"; }
deliver() {
  "${HASH_INTEGRATIONS_BIN:-$(git rev-parse --show-toplevel)/target/debug/hash-integrations}" deliver \
    --catalog work/sap.ducklake --publication work/published.json --instance sap-mock "$@"
}

# Labs owns extraction. Stand in for a completed dlt collection by atomically
# loading the mock generator's Delta snapshot into the local DuckLake catalog.
bronze() {
  local load_id table dir
  [[ -d work/delta/vbak/_delta_log ]] || { echo 'No SAP snapshot: run ./demo.sh run first' >&2; return 1; }
  load_id=$(date -u +%Y%m%dT%H%M%SZ)
  {
    echo 'load delta; begin; create schema if not exists bronze;'
    echo "select error('Incomplete SAP collection: ' || table_name)
          from information_schema.tables
          where table_schema = 'bronze' and not exists (
              select 1 from glob('work/delta/*/_delta_log/*.json')
              where split_part(file, '/', 3) = table_name
          );"
    for dir in work/delta/*; do
      table=${dir##*/}
      [[ -d "$dir/_delta_log" && $table =~ ^[a-z][a-z0-9_]*$ ]] || continue
      echo "create or replace table bronze.\"$table\" as
        select *, '$load_id' as _dlt_load_id,
               md5('$table:' || row_number() over ()::varchar) as _dlt_id
        from delta_scan('$dir');"
    done
    echo 'commit;'
  } | lake >/dev/null
}

case "${1:-run}" in
  run)
    labs=${LABS_DIR:-"$PWD/../../../../../../labs"}
    [[ -f "$labs/libs/sap-mock-data/uv.lock" ]] || { echo 'Set LABS_DIR to a Labs checkout containing libs/sap-mock-data' >&2; exit 1; }
    UV_PROJECT_ENVIRONMENT="$PWD/work/generator-venv" uv run --frozen --python 3.12 \
      --project "$labs/libs/sap-mock-data" sap-mock generate "$PWD/work/delta" \
      --seed "${SEED:-42}" --scale-factor "${SCALE:-0.1}" --scenarios demo
    bronze ;;
  load) bronze ;;
  transform) ;;
  send-local) deliver; exit ;;
  verify-local) deliver --verify-only; exit ;;
  *) echo 'Usage: ./demo.sh [run|load|transform|send-local|verify-local]' >&2; exit 2 ;;
esac

flags=(--profiles-dir . --quiet --warn-error-options '{"error":["NoNodesForSelectionCriteria"]}'
       --no-send-anonymous-usage-stats --no-version-check --write-json)
dbt check --select path:checks "${flags[@]}"
jq -e '[.results[] | select(.status=="pass") | .unique_id] == ["check.sap_graph.mapped_outputs"]' \
  target/run_results.json >/dev/null
dbt build --select +tag:gold --exclude resource_type:test "${flags[@]}"
dbt test --select path:tests "${flags[@]}"
jq -e '[.results[] | select(.status=="pass") | .unique_id] | sort ==
  ["test.sap_graph.graph_integrity","test.sap_graph.mapping_integrity","test.sap_graph.sales_order_parity"]' \
  target/run_results.json >/dev/null
lake < export.sql
jq -e --slurpfile published work/next.json -f check-mappings.jq target/manifest.json >/dev/null
# The handoff is dbt's unmodified manifest. Only the offline preview gets samples.
jq -r --slurpfile manifest target/manifest.json --rawfile html viewer.html '
  . = {manifest: $manifest[0], counts, samples, version} |
  ($html | split("__DATA__")) as $parts |
  $parts[0] + (tojson | gsub("<"; "\\u003c")) + $parts[1]
' work/next.json > work/next.html
cp target/manifest.json work/next-manifest.json
mv work/next-manifest.json work/manifest.json
mv work/next.html work/index.html
mv work/next.json work/published.json
echo "Open $PWD/work/index.html"
