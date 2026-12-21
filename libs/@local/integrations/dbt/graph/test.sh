#!/usr/bin/env bash
# A project outside HASH, a separate local catalog, no object storage or Graph.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
example="$root/examples/directory"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
project="$tmp/external project"
mkdir -p "$project" "$tmp/warehouse"
cp -R "$example"/{dbt_project.yml,models,macros} "$project/"
cd "$tmp/warehouse"
unset DBT_ENV_SECRET_S3_KEY DBT_ENV_SECRET_S3_SECRET HASH_DBT_BRONZE_SCHEMA
run() { "$root/run.sh" "$project" "$PWD"; }
lake() { duckdb -no-agent -no-init -bail -noheader -list 'ducklake:graph.ducklake' "$@"; }
reject() {
  if run >report 2>&1 || ! grep -Fq "$1" report; then
    head -30 report >&2
    echo "Expected rejection by $1" >&2
    exit 1
  fi
  cmp published.json previous.json
}

# A standalone integration owns the three outputs. Only the reusable package
# is installed; there is no runner-generated model list or --vars.
sdk="$tmp/sdk/examples/directory"
mkdir -p "$sdk" "$tmp/sdk/graph/packages"
cp -R "$example"/{dbt_project.yml,packages.yml,models,macros} "$sdk/"
cp -R "$root/graph/packages/hash_projection" "$tmp/sdk/graph/packages/"
(
  cd "$sdk"
  export HASH_DBT_CATALOG="$PWD/graph.ducklake" DBT_PROFILES_DIR="$root"
  lake <"$example/fixtures/bronze.sql" >/dev/null
  dbt deps --quiet --no-send-anonymous-usage-stats --no-version-check
  dbt build --quiet --write-json --no-send-anonymous-usage-stats --no-version-check \
    --select +tag:gold --warn-error-options '{"error":["NoNodesForSelectionCriteria"]}'
  jq -e 'any(.results[]; .unique_id == "test.hash_projection.mapping_parity" and .status == "pass")' \
    target/run_results.json >/dev/null
)
jq -e '([.nodes[] | select(.resource_type == "model" and .schema == "gold") | .unique_id] | sort) ==
  ["model.directory.entities", "model.directory.links", "model.directory.mappings"] and
  .nodes["model.directory.people"].meta.hash.kind == "entity" and
  .nodes["model.directory.people"].columns.name.meta.hash.property_type == "https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1" and
  .nodes["model.directory.memberships"].meta.hash.kind == "link"' \
  "$sdk/target/manifest.json" >/dev/null

# The host CLI may already have Graph credentials in its environment.
export HASH_SERVICE_SECRET=sentinel
printf '%s\n' "{% if env_var('HASH_SERVICE_SECRET', '') %}{{ exceptions.raise_compiler_error('Graph secret exposed') }}{% endif %}" \
  >>"$project/models/people.sql"

"$root/run.sh" "$project" --check
lake <"$example/fixtures/bronze.sql" >/dev/null
# Vendor tables may share names with the package's output tables.
lake -c 'create table bronze.links(id integer)' >/dev/null
run
[[ ! -e $project/target && ! -e $project/work && ! -e $project/logs ]]
# Static projections start with SQL, not Jinja whitespace or an unused unit lookup.
jq -e '[.nodes["model.directory.projected_entities", "model.directory.projected_links"].compiled_code] |
  all(.[]; startswith("SELECT\n") and (contains("WITH units") | not) and (contains("\n\n\n") | not)) and
  (.[0] | contains("\n\nUNION ALL\n\nSELECT\n"))' target/manifest.json >/dev/null
jq -e '.nodes["model.directory.memberships"].meta.hash |
  .left.identity == ["id"] and .right.identity == ["team"]' \
  target/manifest.json >/dev/null
jq -e '.counts == {mappings:6, entities:3, links:2} and (.tables | length) == 2 and
  .instance == "directory" and (.references.entities | length) == 2 and
  (.references.links | length) == 1 and (.references.properties | length) > 0 and
  (.references.data | length) > 0 and (has("types") | not)' published.json >/dev/null
jq -e '.nodes["model.directory.teams"] |
  .meta.hash.identity == ["name"] and .columns.name.meta.hash.data_type != null' \
  target/manifest.json >/dev/null
mkdir -p "$root/work/directory/target"
cp target/manifest.json "$root/work/directory/target/"

# The same project must read an ingested snapshot without leaking loader metadata.
lake -c "create schema ingested;
  create table ingested.people as
    select id, 'Alicia' as name, team, 'load-1' as _dlt_load_id, 'row-1' as _dlt_id
    from bronze.people where id=1" >/dev/null
export HASH_DBT_BRONZE_SCHEMA=ingested
run
[[ $(lake -c "select count(*) from information_schema.columns where table_schema='silver' and table_name='stg_people' and starts_with(column_name, '_dlt_')") == 0 ]]
jq -e '.sources["source.directory.directory.people"].schema == "ingested"' target/manifest.json >/dev/null
jq -e '.counts.entities==2 and .counts.links==1' published.json >/dev/null
[[ $(lake -c "select count(*) from gold.entities where properties::varchar like '%Alicia%' and properties::varchar like '%dataTypeId%'") == 1 ]]
cp published.json previous.json

# Replacing a table with an invalid output must not invalidate the old snapshot.
version=$(jq -r .version published.json)
for replacement in "'https://hash.ai/@h/types/entity-type/person/v/1' as link_type" \
  'right_type as left_type, right_id as left_id'; do
  printf "select * replace (%s) from {{ ref('projected_links') }}\n" "$replacement" >"$project/models/outputs/links.sql"
  reject mapping_integrity
  [[ $(lake -c "select left_id from gold.links at (version => $version)") == 1 ]]
done
cp "$example/models/outputs/links.sql" "$project/models/outputs/"
printf '\nvars: {hash_instance: custom-directory}\n' >>"$project/dbt_project.yml"
run
jq -e '.instance == "custom-directory"' published.json >/dev/null
cp published.json previous.json

# Even passing tests cannot authorize a later, untested snapshot.
cat >>"$project/dbt_project.yml" <<'YAML'
on-run-end:
  - "{% if flags.WHICH == 'test' %}delete from gold.links{% else %}select 1{% endif %}"
YAML
reject 'DuckLake snapshot changed during validation'
[[ $(lake -c 'select count(*) from gold.links') == 0 ]]
version=$(jq -r .version published.json)
[[ $(lake -c "select count(*) from gold.links at (version => $version)") == 1 ]]
cp "$example/dbt_project.yml" "$project/"

# Only complete, versioned IDs of the appropriate kind are accepted.
for kind in entity property data; do
  awk -v kind="$kind" '{gsub("https://[^ ]*/types/" kind "-type/[a-z-]+/v/1", "short-name"); print}' \
    "$example/models/people.yml" >"$project/models/people.yml"
  reject "expected a full versioned $kind type URL"
done
# Misconfigured column declarations must fail even in offline check mode.
awk '{print} /data_type:/ {print "              currency: code"}' \
  "$example/models/people.yml" >"$project/models/people.yml"
if "$root/run.sh" "$project" --check >report 2>&1 || ! grep -Fq 'exactly one' report; then
  head -30 report >&2
  exit 1
fi
reject 'exactly one'

# Reject a second version of the same Graph property, even on another column.
awk '{print} /columns:/ {copy=1; next} copy {extra=extra $0 "\n"}
  END {sub(/name: name/, "name: team", extra); sub(/name\/v\/1/, "name/v/2", extra); printf "%s", extra}' \
  "$example/models/people.yml" >"$project/models/people.yml"
reject 'duplicate property mapping'
awk '{print} /identity:/ {print "          unexpected: true"}' \
  "$example/models/people.yml" >"$project/models/people.yml"
reject 'expected exactly these mapping fields'
cp "$example/models/people.yml" "$project/models/"

# Even when the integration overrides the mappings model, the shared test
# compares its rows to every declaration, retaining duplicate multiplicity.
printf '%s\n' 'with rules as ({{ hash_projection.mappings() }})' \
  'select * from rules union all select * from rules where role = '\''identity'\''' \
  >"$project/models/outputs/mappings.sql"
reject mapping_parity
cp "$example/models/outputs/mappings.sql" "$project/models/outputs/"

# An ordered composite identity and its endpoint must encode the same values.
for name in people memberships; do
  awk '{sub(/identity: \[id\]/, "identity: [id, team]"); print}' \
    "$example/models/$name.yml" >"$project/models/$name.yml"
done
lake -c "update ingested.people set team='A::B%3A'" >/dev/null
run
jq -e '.nodes["model.directory.people"].meta.hash.identity == ["id","team"]' target/manifest.json >/dev/null
[[ $(lake -c 'select left_id from gold.links') == '1::A%3A%3AB%253A' ]]
cp published.json previous.json
lake -c 'update ingested.people set id=null' >/dev/null
reject 'NULL identity key'
lake -c "update ingested.people set id=1, team='Engineering'" >/dev/null
cp "$example/models/people.yml" "$example/models/memberships.yml" "$project/models/"

# An old physical output cannot hide an invalid integration configuration.
cp "$project/models/outputs/mappings.sql" "$tmp/mappings.sql"
printf "{{ config(alias='not_mappings') }}\n" >"$project/models/outputs/mappings.sql"
cat "$tmp/mappings.sql" >>"$project/models/outputs/mappings.sql"
reject mapped_outputs
mv "$tmp/mappings.sql" "$project/models/outputs/mappings.sql"
# An omitted mapped model must fail, but an explicitly empty link set is valid.
awk '{sub(/kind: link/, "kind: typo"); print}' "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject mapped_outputs
cp "$example/models/memberships.yml" "$project/models/"
printf "{{ hash_projection.graph_output('link', []) }}\n" >"$project/models/projection/projected_links.sql"
reject mapped_outputs
rm "$project/models/memberships."{sql,yml}
run
jq -e '.counts.links==0 and .counts.mappings==4' published.json >/dev/null
# Check the JSON scalar itself, not just its declared dataTypeId.
awk '/^    name,/ {print "    id > 1 AS active,"} {print}' \
  "$example/models/people.sql" >"$project/models/people.sql"
cat >>"$project/models/people.yml" <<'YAML'
      - name: active
        config:
          meta:
            hash:
              property_type: https://example.org/types/property-type/active/v/1
              data_type: https://blockprotocol.org/@blockprotocol/types/data-type/boolean/v/1
YAML
run
[[ $(lake -c "select json_type(p.value, '$.value'), p.value ->> 'value'
  from gold.entities e, json_each(e.properties, '$.value') p
  where p.key = 'https://example.org/types/property-type/active/'") == 'BOOLEAN|false' ]]
cp published.json previous.json
awk '{sub(/text\/v\/1/, "unknown/v/1"); print}' "$example/models/people.yml" >"$project/models/people.yml"
reject 'unsupported static data type'
cp "$example/models/people."{sql,yml} "$project/models/"

# A renamed input updates the native ref edge without changing the runner.
cp "$example/models/memberships.sql" "$project/models/joins_team.sql"
awk '{sub(/name: memberships/, "name: joins_team"); print}' "$example/models/memberships.yml" >"$project/models/joins_team.yml"
printf "{{ hash_projection.graph_output('link', ['joins_team']) }}\n" >"$project/models/projection/projected_links.sql"
run
jq -e '.counts.links==1 and .counts.mappings==6' published.json >/dev/null
jq -e '.nodes["model.directory.projected_links"].depends_on.nodes == ["model.directory.joins_team"]' \
  target/manifest.json >/dev/null
cp published.json previous.json
lake -c 'insert into ingested.people select * from ingested.people' >/dev/null
reject 'duplicate projected identity'
echo 'External graph project, incremental changes and rejection checks passed.'
