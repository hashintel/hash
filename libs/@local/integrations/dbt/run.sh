#!/usr/bin/env bash
# Keep the external dbt project read-only. HASH owns the catalog and run artifacts.
set -euo pipefail
# Do not pass delivery credentials to project SQL, macros or subprocesses.
unset HASH_SERVICE_SECRET HASH_GRAPH_SERVICE_SECRET HASH_ACTOR_ID HASH_WEB_ID HASH_GRAPH_HTTP_PORT
if [[ $# -lt 2 || $# -gt 3 || ! -f $1/dbt_project.yml || ( $2 == --check && $# != 2 ) ]]; then
  echo 'Usage: run.sh <project> --check | <project> <workspace> [delta-directory]' >&2
  exit 2
fi
export HASH_DBT_BRONZE_SCHEMA=${HASH_DBT_BRONZE_SCHEMA:-bronze}
if [[ $# == 3 && $HASH_DBT_BRONZE_SCHEMA != bronze ]]; then
  echo 'The Delta loader writes to bronze; unset HASH_DBT_BRONZE_SCHEMA to use it.' >&2
  exit 2
fi
root=$(cd "$(dirname "$0")" && pwd -P)
project=$(cd "$1" && pwd -P)
ontology=${HASH_DBT_ONTOLOGY:-$root/graph/packages/hash_projection/ontology.json}
if [[ $ontology != /* ]]; then ontology=$PWD/$ontology; fi
[[ -f $ontology ]] || { echo "Missing ontology: $ontology" >&2; exit 1; }
umask 077
if [[ $2 == --check ]]; then
  scratch=$(mktemp -d)
  trap 'rm -rf "$scratch"' EXIT
  cd "$scratch"
  export HASH_DBT_ONTOLOGY="$PWD/ontology.json"
else
  if [[ $# == 3 ]]; then
    HASH_DBT_DELTA=$(cd "$3" && pwd -P)
    export HASH_DBT_DELTA
  fi
  mkdir -p "$2"
  cd "$2"
  mkdir .lock 2>/dev/null || { echo "Workspace is busy: $PWD" >&2; exit 1; }
  trap 'rm -f .lock/candidate.json .lock/next.json .lock/ontology.json; rmdir .lock' EXIT
  export HASH_DBT_ONTOLOGY="$PWD/.lock/ontology.json"
fi
# Validation, build and tests must see the same definitions even during a refresh.
cp "$ontology" "$HASH_DBT_ONTOLOGY"
export HASH_DBT_CATALOG="$PWD/graph.ducklake"
flags=(--project-dir "$project" --profiles-dir "$root" --packages-install-path "$root/graph/packages"
       --target-path "$PWD/target" --log-path "$PWD/logs" --quiet --write-json
       --warn-error-options '{"error":["NoNodesForSelectionCriteria"]}'
       --no-send-anonymous-usage-stats --no-version-check)

# Selection scopes the resources checked, not the checks. Include root models.
# dbt can exit successfully with disabled checks, so verify their results too.
dbt check "${flags[@]}" --profile hash_verify --select '*'
jq -e '(["check.hash_projection.bronze_sources", "check.hash_projection.mapped_outputs",
        "check.hash_projection.mapping_declarations", "check.hash_projection.required_tests"]
       - [.results[] | select(.status == "pass").unique_id]) as $missing |
  if $missing == [] then true else error("Missing or unsuccessful checks: " + ($missing | join(", "))) end' \
  target/run_results.json >/dev/null
# dbt-oss 2.0.15 checks cannot see column meta or open ontology.json.
# Validate both using the complete graph and an in-memory DuckDB connection.
dbt run-operation hash_projection.validate_mappings "${flags[@]}" --profile hash_verify
if [[ $2 == --check ]]; then exit 0; fi

cli=(duckdb -no-agent -no-init -bail)
target=local
if [[ ${HASH_DBT_TARGET:-} == shared ]]; then
  [[ $# == 2 ]] || { echo 'Load bronze into PostgreSQL DuckLake before running shared mode.' >&2; exit 2; }
  : "${PGHOST:?Missing PGHOST}" "${PGDATABASE:?Missing PGDATABASE}"
  export HASH_DBT_CATALOG=postgres:
  export HASH_S3_ENDPOINT=${HASH_S3_ENDPOINT:-s3.amazonaws.com} HASH_S3_USE_SSL=${HASH_S3_USE_SSL:-true}
  export HASH_S3_BUCKET=${HASH_S3_BUCKET:-hash-integrations} AWS_REGION=${AWS_REGION:-us-east-1}
  target=shared
elif [[ -n ${HASH_DBT_TARGET:-} ]]; then
  echo 'Set HASH_DBT_TARGET=shared or leave it unset for a file catalog.' >&2
  exit 2
elif [[ $# == 3 || -n ${DBT_ENV_SECRET_S3_KEY:-} ]]; then
  export HASH_S3_ENDPOINT=${HASH_MINIO_ENDPOINT:-127.0.0.1:9000} HASH_S3_USE_SSL=false
  export HASH_S3_BUCKET=hash-integrations AWS_REGION=us-east-1
  target=minio
fi
if [[ $target != local ]]; then
  : "${DBT_ENV_SECRET_S3_KEY:?Missing S3 key}" "${DBT_ENV_SECRET_S3_SECRET:?Missing S3 secret}"
  cli+=(-cmd "$(<"$root/../../../../apps/hash-integrations/minio.sql")")
fi
if [[ $# == 3 ]]; then
  source "$root/graph/load-delta.sh"
fi
[[ $target == shared || -s $HASH_DBT_CATALOG ]] || { echo 'Missing bronze catalog: load a complete snapshot first.' >&2; exit 1; }

# Credentials alone do not redirect an existing local catalog to object storage.
if [[ $target != local ]]; then
  "${cli[@]}" -readonly "ducklake:$HASH_DBT_CATALOG" -c "
    select error('Expected a DuckLake catalog backed by the configured S3 bucket')
    where not exists (select 1 from ducklake_settings(current_database())
                      where starts_with(data_path, 's3://' || getenv('HASH_S3_BUCKET') || '/'));
    select error('Disable DuckLake data inlining before loading bronze')
    where not coalesce((select bool_and(value = '0') from ducklake_options(current_database())
                        where option_name = 'data_inlining_row_limit'), false);" >/dev/null
fi

flags+=(--profile hash_graph --target "$target")
dbt build "${flags[@]}" --select +tag:gold --exclude resource_type:test
# A project hook or another writer can change the catalog despite the runner lock.
# Only publish if the export still sees the snapshot we started testing.
# MinIO's CREATE SECRET prints a success table before the query result.
tested_version=$("${cli[@]}" -readonly -noheader -list "ducklake:$HASH_DBT_CATALOG" \
  -c 'select id from ducklake_current_snapshot(current_database())' | tail -n 1)
dbt test "${flags[@]}" --select resource_type:test
jq -e 'all(.results[]; .status=="pass") and
  (["test.hash_projection.graph_integrity", "test.hash_projection.mapping_integrity",
    "test.hash_projection.mapping_parity", "test.hash_projection.output_schema",
    "test.hash_projection.ontology_integrity"] - [.results[].unique_id] == [])' \
  target/run_results.json >/dev/null

"${cli[@]}" -readonly "ducklake:$HASH_DBT_CATALOG" <"$root/graph/export.sql" >/dev/null
if ! jq -e --arg version "$tested_version" '(.version | tostring) == $version' .lock/candidate.json >/dev/null; then
  echo 'DuckLake snapshot changed during validation; refusing to publish.' >&2
  exit 1
fi
# Publish both empty-model declarations and concrete unit types used by rows.
instance=$(jq -ec '.nodes["test.hash_projection.mapping_parity"].meta.hash_instance | strings | select(length > 0)' target/manifest.json)
jq --argjson instance "$instance" '{instance: $instance, version, tables, counts, references: {
  entities: [.rules[] | select(.role == "identity") | .entity_type] | unique,
  links: [.rules[] | select(.role == "left" or .role == "right")] | group_by(.model_id) |
    map({link: .[0].entity_type, left: (.[] | select(.role == "left").endpoint_type),
         right: (.[] | select(.role == "right").endpoint_type)}) | unique,
  properties: [.rules[].property_type | strings] | unique,
  data: [(.rules[].data_type | strings), .assigned[]?] | unique
}}' .lock/candidate.json >.lock/next.json
mv .lock/next.json published.json
jq .counts published.json
