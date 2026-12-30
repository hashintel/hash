#!/usr/bin/env bash
# A project outside HASH, a separate local catalog, no object storage or Graph.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
example="$root/examples/directory"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
project="$tmp/examples/directory"
package="$tmp/graph/packages/hash_projection"
mkdir -p "$project" "$package"
cp -R "$example"/{dbt_project.yml,packages.yml,models,macros,ontology.json} "$project/"
cp -R "$root/graph/packages/hash_projection/." "$package/"
cd "$project"
unset HASH_SERVICE_SECRET HASH_GRAPH_SERVICE_SECRET HASH_ACTOR_ID HASH_WEB_ID
unset DBT_ENV_SECRET_S3_KEY DBT_ENV_SECRET_S3_SECRET HASH_DBT_BRONZE_SCHEMA HASH_DBT_ONTOLOGY
export DBT_PROFILES_DIR="$root" HASH_DBT_CATALOG="$PWD/graph.ducklake"
export DBT_SEND_ANONYMOUS_USAGE_STATS=false DBT_DISABLE_VERSION_CHECK=true
dbt deps --quiet

# CI must detect disabled checks even when dbt reports a successful exit.
check() {
  dbt check --quiet --profile hash_verify --select '*' &&
    jq -e '(["bronze_sources", "mapped_outputs", "mapping_declarations", "required_tests"] |
      map("check.hash_projection." + .)) as $required |
      ($required - [.results[] | select(.status == "pass").unique_id]) as $missing |
      if $missing != [] then error("Missing or unsuccessful checks: " + ($missing | join(", "))) else true end' \
      target/run_results.json >/dev/null &&
    dbt run-operation hash_projection.validate_mappings --quiet --profile hash_verify
}
run() { check && dbt build --quiet; }
lake() { duckdb -no-agent -no-init -bail -noheader -list 'ducklake:graph.ducklake' "$@"; }
publication() { lake -c 'select to_json(p) from hash_projection.publications as p order by version desc limit 1'; }
reject() {
  if (check && dbt build --quiet --exclude hash_projection.publications) >report 2>&1 || ! grep -Fq "$1" report; then
    head -30 report >&2
    echo "Expected rejection by $1" >&2
    exit 1
  fi
  [[ $(publication) == "$previous" ]]
}

lake <"$example/fixtures/bronze.sql" >/dev/null
# Vendor tables may share names with the package's output tables.
lake -c 'create table bronze.links(id integer)' >/dev/null
check
dbt run --quiet
previous=$(publication)
jq -e '.counts == {mappings:6, entities:3, links:2}' <<<"$previous" >/dev/null
printf "select error('broken Silver input') as id\n" >models/people.sql
if dbt run --quiet >report 2>&1 || ! grep -q 'broken Silver input' report; then exit 1; fi
[[ $(publication) == "$previous" ]]
cp "$example/models/people.sql" models/
dbt build --quiet
jq -e '(["graph_integrity","mapping_integrity","mapping_parity","output_schema","ontology_integrity"] |
  map("test.hash_projection." + .)) as $required |
  ($required - [.results[] | select(.status == "pass").unique_id]) == []' target/run_results.json >/dev/null
jq -e '(.nodes["model.hash_projection.publications"].depends_on.nodes | sort) ==
  ["model.hash_projection.entities", "model.hash_projection.links", "model.hash_projection.mappings"] and
  .nodes["model.directory.people"].meta.hash.kind == "entity" and
  .nodes["model.directory.people"].columns.name.meta.hash.property_type == "https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1" and
  .nodes["model.directory.memberships"].meta.hash.kind == "link"' target/manifest.json >/dev/null

# Static projections start with SQL, not Jinja whitespace or an unused unit lookup.
jq -e '[.nodes["model.directory.projected_entities", "model.directory.projected_links"].compiled_code] |
  all(.[]; startswith("SELECT\n") and (contains("WITH units") | not) and (contains("\n\n\n") | not)) and
  (.[0] | contains("\n\n    UNION ALL\n\n    SELECT\n"))' target/manifest.json >/dev/null
jq -e '.nodes["model.directory.memberships"].meta.hash |
  .left.identity == ["id"] and .right.identity == ["team"]' \
  target/manifest.json >/dev/null
jq -e '.counts == {mappings:6, entities:3, links:2} and (.tables | length) == 2 and
  .instance == "directory" and (.type_references.entities | length) == 2 and
  (.type_references.links | length) == 1 and (.type_references.properties | length) > 0 and
  (.type_references.data | length) > 0 and (has("types") | not)' <<<"$(publication)" >/dev/null
jq -e '.nodes["model.directory.teams"] |
  .meta.hash.identity == ["name"] and .columns.name.meta.hash.data_type != null' \
  target/manifest.json >/dev/null
mkdir -p "$root/work/directory/target"
cp target/manifest.json "$root/work/directory/target/"

# The mapping table exposes the same expressions the projections actually used.
lake -json -c 'select kind, role, value_sql, data_type_sql from gold.mappings' >rules.json
jq -e --slurpfile rules rules.json '
  {entity: .nodes["model.directory.projected_entities"].compiled_code,
   link: .nodes["model.directory.projected_links"].compiled_code} as $sql |
  all($rules[0][]; . as $rule | ($sql[.kind] | contains($rule.value_sql)) and
    (.role != "property" or ($sql[.kind] | contains($rule.data_type_sql))))' target/manifest.json >/dev/null

# Golden UUIDv5 vectors from the original sender. Both endpoints are web-independent.
[[ $(lake -c "select entity_uuid from gold.entities where source_id='1'") == 48f7aceb-503a-51a8-8306-21a6bfd20d4e ]]
[[ $(lake -c "select entity_uuid from gold.links where left_id='1'") == e5416966-12a0-5323-9f09-6b4e982fbda9 ]]
lake -c "select link_data from gold.links where left_id='1'" | jq -e '. == {
  leftEntityId:"00000000-0000-0000-0000-000000000000~48f7aceb-503a-51a8-8306-21a6bfd20d4e",
  rightEntityId:"00000000-0000-0000-0000-000000000000~9a5532ae-571f-52e6-a888-21f1acf01255"}' >/dev/null
# A single Bronze edit updates one entity in place and leaves links unchanged.
first=$(publication)
lake -c "UPDATE bronze.people SET name='Alicia' WHERE id=1" >/dev/null
dbt run --quiet
second=$(publication)
jq -e --argjson first "$first" '.tables == $first.tables and .version > $first.version' <<<"$second" >/dev/null
start=$(jq '.version + 1' <<<"$first")
end=$(jq '.version' <<<"$second")
[[ $(lake -c "SELECT change_type FROM ducklake_table_changes('graph','gold','entities',$start,$end) ORDER BY 1") == $'update_postimage\nupdate_preimage' ]]
[[ $(lake -c "SELECT count(*) FROM ducklake_table_changes('graph','gold','links',$start,$end)") == 0 ]]

# An unmapped clock stays NULL. Upgrade an older warehouse on the next incremental run.
[[ $(lake -c 'select count(decision_at) from gold.entities') == 0 ]]
[[ $(lake -c 'select count(decision_at) from gold.links') == 0 ]]
lake -c 'alter table gold.entities drop column decision_at; alter table gold.links drop column decision_at;
  alter table gold.entities drop column entity_uuid;
  alter table gold.links drop column entity_uuid; alter table gold.links drop column link_data' >/dev/null

# The same project must read an ingested snapshot without leaking loader metadata.
lake -c "create schema ingested;
  create table ingested.people as
    select id, 'Alicia' as name, team, 'batch-1' as loader_batch, 'row-1' as loader_row
    from bronze.people where id=1" >/dev/null
export HASH_DBT_BRONZE_SCHEMA=ingested
run
[[ $(lake -c "select count(*) from information_schema.columns where table_schema='silver' and table_name='stg_people' and starts_with(column_name, 'loader_')") == 0 ]]
jq -e '.sources["source.directory.directory.people"].schema == "ingested"' target/manifest.json >/dev/null
jq -e '.counts.entities==2 and .counts.links==1' <<<"$(publication)" >/dev/null
[[ $(lake -c "select count(*) from gold.entities where properties::varchar like '%Alicia%' and properties::varchar like '%dataTypeId%'") == 1 ]]
previous=$(publication)

# Prove these fail at dbt check, not in the operation or the warehouse. The
# failed check leaves its results in the workspace.
reject_check() {
  reject "$2"
  jq -e --arg id "check.hash_projection.$1" \
    'any(.results[]; .unique_id == $id and .status == "fail")' target/run_results.json >/dev/null
}
awk '{print} /identity:/ {print "          decision_at: [updated_at]"}' \
  "$example/models/people.yml" >"$project/models/people.yml"
reject_check mapping_declarations 'expected decision_at to name a column'
for identity in '[]' 'id' '[id, ID]' '[null]' '[1]' "['  ']"; do
  awk -v value="$identity" '{sub(/identity: \[id\]/, "identity: " value); print}' \
    "$example/models/people.yml" >"$project/models/people.yml"
  reject_check mapping_declarations 'people'
done
cp "$example/models/people.yml" "$project/models/"
awk '{sub(/identity: \[team\]/, "identity: []"); print}' \
  "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject_check mapping_declarations 'memberships.right'
awk '{sub(/person\/v\/1/, "person/v/999"); print}' \
  "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject_check mapping_declarations 'no entity mapping for endpoint type'

# Matching declarations with an unknown version still need the ontology operation.
awk '{sub(/person\/v\/1/, "person/v/999"); print}' "$example/models/people.yml" >"$project/models/people.yml"
reject 'missing ontology type'
cp "$example/models/memberships.yml" "$project/models/"
awk '{sub(/text\/v\/1/, "boolean/v/1"); print}' "$example/models/people.yml" >"$project/models/people.yml"
reject 'incompatible data type'
awk '/columns:/{exit} {print}' "$example/models/people.yml" >"$project/models/people.yml"
reject 'missing required property mapping'
cp "$example/models/people.yml" "$project/models/"
awk '{sub(/institution\//, "person/"); print}' "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject 'link destination not permitted'
awk '{sub(/person\//, "institution/"); print}' "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject 'link not permitted from'
awk '{sub(/affiliated-with\//, "person/"); print}' "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject 'entity/link kind mismatch'
cp "$example/models/memberships.yml" "$project/models/"

# A source must bind to the configured schema and not bypass staging.
awk '/schema:/ {print "    schema: bronze"; next} {print}' \
  "$example/models/sources.yml" >"$project/models/sources.yml"
reject_check bronze_sources 'expected the configured bronze schema'
cp "$example/models/sources.yml" "$project/models/"
printf "select * from {{ source('directory', 'people') }}\n" >"$project/models/people.sql"
reject_check bronze_sources 'read bronze through a staging model'
cp "$example/models/people.sql" "$project/models/"

# A successful dbt exit is not proof that the package checks or tests ran.
for setting in '+enabled: false' '+severity: warn' '+limit: 0' '+error_if: "> 100"'; do
  cp "$example/dbt_project.yml" "$project/"
  printf '\ndata_tests:\n  hash_projection:\n    mapping_parity:\n      %s\n' "$setting" >>"$project/dbt_project.yml"
  reject_check required_tests 'mapping_parity'
done
cp "$example/dbt_project.yml" "$project/"
printf '\nchecks:\n  hash_projection:\n    required_tests:\n      +enabled: false\n' >>"$project/dbt_project.yml"
reject 'Missing or unsuccessful checks: check.hash_projection.required_tests'
cp "$example/dbt_project.yml" "$project/"

# The same schema checks apply to inherited properties and link constraints.
base="$example/ontology.json"
# Schema errors must fail the in-memory operation, not just a later warehouse test.
reject_catalog() {
  jq "$1" "$base" >"$tmp/invalid.json"
  if HASH_DBT_ONTOLOGY="$tmp/invalid.json" check >report 2>&1 || ! grep -Fq "$2" report; then
    head -30 report >&2
    echo "Expected offline rejection: $2" >&2
    exit 1
  fi
}
reject_catalog 'del(.propertyTypes)' 'Expected an ontology propertyTypes array'
reject_catalog '.dataTypes = []' 'nonempty dataTypes'
reject_catalog '.entityTypes += [.entityTypes[-1]]' 'Duplicate entity type'
reject_catalog '(.dataTypes[] | select(.title=="Text")) |= (.allOf=[{"$ref":."$id"}])' 'cyclic data type inheritance'
reject_catalog '(.dataTypes[] | select(.title=="Text").abstract) = true' 'abstract data type'
reject_catalog '(.entityTypes[] | select(.title=="Person").properties[
  "https://blockprotocol.org/@blockprotocol/types/property-type/name/"]."$ref") |= sub("v/1$"; "v/2")' \
  'expected single property at version'

export HASH_DBT_ONTOLOGY="$tmp/inherited.json"
jq '(.entityTypes[] | select(.title=="Person")) as $person |
  "https://example.org/types/entity-type/parent/v/1" as $parent |
  (.entityTypes[] | select(.title=="Person")) |=
    (del(.properties,.links,.required) + {allOf:[{"$ref":$parent}]}) |
  .entityTypes += [($person | ."$id"=$parent | .links[] += {minItems:1,maxItems:1}),
    {"$id":"https://example.org/types/entity-type/secondary/v/1",
     allOf:[{"$ref":"https://hash.ai/@h/types/entity-type/affiliated-with/v/1"}]},
    {"$id":"https://example.org/types/entity-type/member/v/3",
     allOf:[{"$ref":"https://example.org/types/entity-type/secondary/v/1"},
            {"$ref":"https://hash.ai/@h/types/entity-type/affiliated-with/v/1"}]}]' "$base" >"$HASH_DBT_ONTOLOGY"
# Two paths to the same parent must count the single concrete link exactly once.
awk '{sub("hash.ai/@h/types/entity-type/affiliated-with/v/1", "example.org/types/entity-type/member/v/3"); print}' \
  "$example/models/memberships.yml" >"$project/models/memberships.yml"
run
previous=$(publication)
# A source's rule for the concrete link overrides the more permissive parent.
jq '(.entityTypes[] | select(.title=="Person").links["https://example.org/types/entity-type/member/v/3"]) =
  {items:{oneOf:[{"$ref":"https://hash.ai/@h/types/entity-type/person/v/1"}]}}' "$HASH_DBT_ONTOLOGY" >specific.json
HASH_DBT_ONTOLOGY=specific.json reject 'link destination not permitted'
printf "select id, team from {{ ref('people') }} where false\n" >"$project/models/memberships.sql"
reject ontology_integrity
cp "$example/models/memberships."{sql,yml} "$project/models/"
jq '(.entityTypes[] | select(.title=="Person").links[]) += {maxItems:0}' "$base" >max.json
HASH_DBT_ONTOLOGY=max.json reject ontology_integrity
lake -c "update ingested.people set name=' '" >/dev/null
reject ontology_integrity
lake -c "update ingested.people set name='Alicia'" >/dev/null
jq '(.entityTypes[] | select(.title=="Person")) |= (.allOf=[{"$ref":."$id"}])' "$base" >cycle.json
HASH_DBT_ONTOLOGY=cycle.json reject 'cyclic type inheritance'

# A link can have properties too. Only the concrete, compatible units used by
# the snapshot should be published, not every type in a shared lookup.
jq '"https://example.org/types/property-type/weight/" as $key |
  (.entityTypes[] | select(.title=="Affiliated With").properties[$key]) = {"$ref":($key+"v/1")} |
  .propertyTypes += [{"$id":($key+"v/1"), oneOf:[{"$ref":"https://hash.ai/@h/types/data-type/integer/v/1"}]}]' \
  "$base" >"$HASH_DBT_ONTOLOGY"
cat >>"$project/models/memberships.yml" <<'YAML'
    columns:
      - name: id
        config:
          meta:
            hash:
              property_type: https://example.org/types/property-type/weight/v/1
              quantity: team
YAML
cat >"$project/macros/hash_units.sql" <<'SQL'
{% macro hash_units() %}
    {{ return([
        dict(family='quantity', code='Engineering', type_id='https://hash.ai/@h/types/data-type/integer/v/1'),
        dict(family='quantity', code='Other', type_id='https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1')
    ]) }}
{% endmacro %}
SQL
run
previous=$(publication)
jq -e '.type_references.data == ["https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
                           "https://hash.ai/@h/types/data-type/integer/v/1"]' <<<"$previous" >/dev/null
lake -c "update ingested.people set team='Other'" >/dev/null
reject ontology_integrity
lake -c "update ingested.people set team='Engineering'" >/dev/null
rm "$project/macros/hash_units.sql"
cp "$example/models/memberships.yml" "$project/models/"
unset HASH_DBT_ONTOLOGY

# Replacing a table with an invalid output must not invalidate the old snapshot.
version=$(jq -r .version <<<"$previous")
for replacement in "'https://hash.ai/@h/types/entity-type/person/v/1' as link_type" \
  'right_type as left_type, right_id as left_id'; do
  printf "select * replace (%s) from {{ ref('projected_links') }}\n" "$replacement" >"$package/models/gold/links.sql"
  reject mapping_integrity
  [[ $(lake -c "select left_id from gold.links at (version => $version)") == 1 ]]
done
for replacement in "'{}'::json as link_data" 'uuid() as entity_uuid'; do
  printf "select * replace (%s) from {{ ref('projected_links') }}\n" "$replacement" >"$package/models/gold/links.sql"
  reject graph_integrity
done
cp "$root/graph/packages/hash_projection/models/gold/links.sql" "$package/models/gold/"
printf '\nvars: {hash_instance: custom-directory}\n' >>"$project/dbt_project.yml"
run
jq -e '.instance == "custom-directory"' <<<"$(publication)" >/dev/null
[[ $(lake -c "select entity_uuid from gold.entities where source_id='1'") == e3609e24-264e-5ac6-bfa3-b7a57c00672b ]]
[[ $(lake -c 'select entity_uuid from gold.links') == 9ecd4250-c6b9-5068-beaa-1c52bc4dde3d ]]
previous=$(publication)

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
if check >report 2>&1 || ! grep -Fq 'exactly one' report; then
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
reject_check mapping_declarations 'expected exactly these mapping fields'
cp "$example/models/people.yml" "$project/models/"

# Even when the package emits duplicate mappings, the shared test
# compares its rows to every declaration, retaining duplicate multiplicity.
printf '%s\n' 'with rules as ({{ hash_projection.mappings() }})' \
  'select * from rules union all select * from rules where role = '\''identity'\''' \
  >"$package/models/gold/mappings.sql"
reject mapping_parity
cp "$root/graph/packages/hash_projection/models/gold/mappings.sql" "$package/models/gold/"

# An ordered composite identity and its endpoint must encode the same values.
for name in people memberships; do
  awk '{sub(/identity: \[id\]/, "identity: [id, team]"); print}' \
    "$example/models/$name.yml" >"$project/models/$name.yml"
done
lake -c "update ingested.people set team='A::B%3A'" >/dev/null
run
jq -e '.nodes["model.directory.people"].meta.hash.identity == ["id","team"]' target/manifest.json >/dev/null
[[ $(lake -c 'select left_id from gold.links') == '1::A%3A%3AB%253A' ]]
[[ $(lake -c "select entity_uuid from gold.entities where source_id like '1::%'") == 711cfb14-44da-5eb8-901b-fd976ed57ddd ]]
previous=$(publication)
lake -c 'update ingested.people set id=null' >/dev/null
reject 'NULL identity key'
lake -c "update ingested.people set id=1, team='Engineering'" >/dev/null
cp "$example/models/people.yml" "$example/models/memberships.yml" "$project/models/"

# An old physical output cannot hide an invalid integration configuration.
cp "$package/models/gold/mappings.sql" "$tmp/mappings.sql"
printf "{{ config(alias='not_mappings') }}\n" >"$package/models/gold/mappings.sql"
cat "$tmp/mappings.sql" >>"$package/models/gold/mappings.sql"
reject mapped_outputs
mv "$tmp/mappings.sql" "$package/models/gold/mappings.sql"
# An omitted mapped model must fail, but an explicitly empty link set is valid.
awk '{sub(/kind: link/, "kind: typo"); print}' "$example/models/memberships.yml" >"$project/models/memberships.yml"
reject mapped_outputs
cp "$example/models/memberships.yml" "$project/models/"
printf "{{ hash_projection.graph_output('link', []) }}\n" >"$project/models/projection/projected_links.sql"
reject mapped_outputs
rm "$project/models/memberships."{sql,yml}
run
previous=$(publication)
jq -e '.counts.links==0 and .counts.mappings==4' <<<"$previous" >/dev/null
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
reject 'unknown or undeclared property'
# Supply a complete custom catalog for properties that don't exist on the demo Person.
export HASH_DBT_ONTOLOGY="$tmp/extended.json"
jq 'def property($key; $type):
      "https://example.org/types/property-type/\($key)/" as $base |
      (.entityTypes[] | select(.title=="Person").properties[$base]) = {"$ref":($base+"v/1")} |
      .propertyTypes += [{schema:{"$id":($base+"v/1"), oneOf:[{"$ref":$type}]}}];
    "https://blockprotocol.org/@blockprotocol/types/data-type/" as $bp |
    "https://hash.ai/@h/types/data-type/" as $hash |
    property("active"; $bp+"boolean/v/1") | property("url"; $hash+"uri/v/1") |
    property("created"; $hash+"datetime/v/1") | property("position"; $bp+"number/v/1") |
    property("details"; $bp+"object/v/1") |
    .dataTypes += [{schema:{"$id":"https://example.org/types/data-type/position/v/1", type:"number",
      allOf:[{"$ref":($hash+"integer/v/1")}]}}]' "$base" >"$HASH_DBT_ONTOLOGY"
run
[[ $(lake -c "select json_type(p.value, '$.value'), p.value ->> 'value'
  from gold.entities e, json_each(e.properties, '$.value') p
  where p.key = 'https://example.org/types/property-type/active/'") == 'BOOLEAN|false' ]]
previous=$(publication)
awk '{sub(/text\/v\/1/, "unknown/v/1"); print}' "$example/models/people.yml" >"$project/models/people.yml"
reject 'unsupported static data type'

# Use the extended Graph snapshot with no running Graph. Check JSON values as well
# as their exact semantic IDs. A JSON object must not become a quoted string.
property() {
  cat >>"$project/models/people.yml" <<YAML
      - name: $1
        config:
          meta:
            hash:
              property_type: https://example.org/types/property-type/$1/v/1
              data_type: $2
YAML
}
cp "$example/models/people.yml" "$project/models/"
property url https://hash.ai/@h/types/data-type/uri/v/1
property created https://hash.ai/@h/types/data-type/datetime/v/1
# Position inherits integer serialization and satisfies the allowed Number ancestor.
property position https://example.org/types/data-type/position/v/1
property details https://blockprotocol.org/@blockprotocol/types/data-type/object/v/1
cat >"$project/models/people.sql" <<'SQL'
select id, name, team, 'https://example.org/1' as url, '2026-01-01T10:00:00Z' as created,
       id as position, '{"active":false,"tags":[1,2]}' as details
from {{ ref('stg_people') }}
SQL
person() { lake -c "select properties from gold.entities where source_id = '1'"; }
run
person | jq -e '.value as $props | def prop($name): $props["https://example.org/types/property-type/\($name)/"];
  prop("url").value == "https://example.org/1" and
  prop("url").metadata.dataTypeId == "https://hash.ai/@h/types/data-type/uri/v/1" and
  prop("created").value == "2026-01-01T10:00:00Z" and prop("position").value == 1 and
  prop("position").metadata.dataTypeId == "https://example.org/types/data-type/position/v/1" and
  prop("details").value == {active:false,tags:[1,2]}' >/dev/null
previous=$(publication)
awk '{sub(/id as position/, "1.5 as position"); print}' "$project/models/people.sql" >bad.sql
mv bad.sql "$project/models/people.sql"
reject 'Expected an integer'

# A completely independent catalog can describe new types, including inheritance.
cp "$example/models/people.yml" "$project/models/"
property tags https://example.org/types/data-type/tags/v/2
property explicit_null https://example.org/types/data-type/null/v/1
property absent https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1
tags_model() {
  printf "select *, %s as tags, 'null'::json as explicit_null, null::varchar as absent from {{ ref('stg_people') }}\n" \
    "$1" >"$project/models/people.sql"
}
tags_model "['a', 'b']"
reject 'unsupported static data type'
export HASH_DBT_ONTOLOGY="$tmp/vendor's types.json"
cat >"$HASH_DBT_ONTOLOGY" <<'JSON'
{"dataTypes":[
  {"$id":"https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1","type":"string"},
  {"$id":"https://example.org/types/data-type/tags/v/2","allOf":[{"$ref":"https://example.org/types/data-type/list/v/1"}]},
  {"$id":"https://example.org/types/data-type/list/v/1","type":"array","abstract":true},
  {"$id":"https://example.org/types/data-type/null/v/1","type":"null"}
]}
JSON
check
run
# SQL NULL omits a property; a JSON null still has a value and a concrete type.
person | jq -e '.value | .["https://example.org/types/property-type/tags/"].value == ["a","b"] and
  .["https://example.org/types/property-type/explicit_null/"] ==
    {value:null,metadata:{dataTypeId:"https://example.org/types/data-type/null/v/1"}} and
  (has("https://example.org/types/property-type/absent/") | not)' >/dev/null
previous=$(publication)
jq -e '.type_references.data | index("https://example.org/types/data-type/tags/v/2")' <<<"$previous" >/dev/null
tags_model "'{}'"
reject 'Expected a JSON array'
jq '.dataTypes += [.dataTypes[0]]' "$HASH_DBT_ONTOLOGY" >duplicate.json
HASH_DBT_ONTOLOGY=duplicate.json reject 'Duplicate data type'
unset HASH_DBT_ONTOLOGY
cp "$example/models/people."{sql,yml} "$project/models/"

# A renamed input updates the native ref edge without changing the package.
cp "$example/models/memberships.sql" "$project/models/joins_team.sql"
awk '{sub(/name: memberships/, "name: joins_team"); print}' "$example/models/memberships.yml" >"$project/models/joins_team.yml"
printf "{{ hash_projection.graph_output('link', ['joins_team']) }}\n" >"$project/models/projection/projected_links.sql"
run
jq -e '.counts.links==1 and .counts.mappings==6' <<<"$(publication)" >/dev/null
jq -e '.nodes["model.directory.projected_links"].depends_on.nodes == ["model.directory.joins_team"]' \
  target/manifest.json >/dev/null
previous=$(publication)
lake -c 'insert into ingested.people select * from ingested.people' >/dev/null
reject 'duplicate projected identity'
echo 'External graph project, incremental changes and rejection checks passed.'
