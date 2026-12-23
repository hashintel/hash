#!/usr/bin/env bash
# Opt-in live check: writes five records to a disposable, migrated Graph web.
set -euo pipefail
: "${HASH_SERVICE_SECRET:?}" "${HASH_WEB_ID:?}" "${HASH_ACTOR_ID:?}" "${HASH_GRAPH_HTTP_PORT:?}"
root=$(cd "$(dirname "$0")/../.." && pwd -P)
dbt="$root/libs/@local/integrations/dbt"
example="$dbt/examples/directory"
workspace=$(mktemp -d)
trap 'rm -rf "$workspace"' EXIT
unset DBT_ENV_SECRET_S3_KEY DBT_ENV_SECRET_S3_SECRET HASH_DBT_BRONZE_SCHEMA HASH_DBT_ONTOLOGY
catalog="$workspace/graph.ducklake"
project="$workspace/project"
mkdir "$project"
cp -R "$example"/{dbt_project.yml,models,macros} "$project/"
duckdb -no-agent -no-init -bail "ducklake:$catalog" <"$example/fixtures/bronze.sql" >/dev/null
"$dbt/run.sh" "$project" "$workspace"
sender=("$root/target/debug/hash-integrations" deliver --catalog "$catalog" --publication "$workspace/published.json")
if "${sender[@]}" --instance wrong-directory --verify-only >"$workspace/report" 2>&1 ||
   ! grep -Fq 'instance does not match' "$workspace/report"; then
  echo 'Expected instance mismatch before delivery' >&2
  exit 1
fi
sender+=(--instance directory)
"${sender[@]}" | tee "$workspace/first.json"
jq -e '.created == 5 and .patched == 0 and .archived == 0 and
  .verified == {entities:3,links:2,properties:3}' "$workspace/first.json" >/dev/null

# Replace gold.links with a different physical table and fail validation. The
# sender must still resolve the UUID and rows of the last tested publication.
printf "select * replace (left_type as link_type) from {{ ref('projected_links') }}\n" >"$project/models/outputs/links.sql"
if "$dbt/run.sh" "$project" "$workspace" >"$workspace/report" 2>&1 ||
   ! grep -Fq mapping_integrity "$workspace/report"; then
  echo 'Expected invalid replacement to fail mapping_integrity' >&2
  exit 1
fi
"${sender[@]}" --verify-only | tee "$workspace/second.json"
jq -e --slurpfile first "$workspace/first.json" '.created == 0 and .patched == 0 and .archived == 0 and
  .snapshot == $first[0].snapshot and .verified == $first[0].verified' "$workspace/second.json" >/dev/null
