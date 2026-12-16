#!/usr/bin/env bash
# Run the real dbt project in isolation. No Labs, Graph, credentials or existing catalog.
set -euo pipefail
cd "$(dirname "$0")"
root=$PWD
mkdir -p work
sandbox=$(mktemp -d "$root/work/fixture.XXXXXXXX")
trap 'rm -rf "$sandbox"' EXIT
cp -R demo.sh dbt_project.yml profiles.yml export.sql viewer.html *.jq checks fixtures macros models tests "$sandbox/"
cd "$sandbox"
mkdir work
lake() { duckdb -no-agent -bail 'ducklake:work/sap.ducklake' "$@"; }
lake < fixtures/bronze.sql >/dev/null
./demo.sh transform

# Compare the port with the Labs inventory, including the two link outputs
# that can't produce rows (LIPS.CHARG and MATDOC.EBELN/EBELP are absent).
jq -e '
  [.nodes[] | select(.meta.hash) | .meta.hash.rules[]] as $rules |
  [.sources[] | select(.source_name == "sap")] as $sources |
  .nodes["model.sap_graph.ontology"].meta.hash_catalog as $catalog |
  ($sources | length) == 23 and ($catalog.types | length) == 376 and ($catalog.units | length) == 187 and
  ($rules | length) == 224 and
  ([$rules[] | select(.role == "identity")] | length) == 21 and
  ([$rules[] | select(.role == "left")] | length) == 36 and
  ([$rules[] | select(.role == "property")] | length) == 131 and
  (.nodes["model.sap_graph.stg_mchb"].depends_on.nodes | sort) == ["source.sap_graph.sap.mara", "source.sap_graph.sap.mcha"] and
  any($rules[]; .model_id == "cp_vbak" and .source_fields == ["VBAK.NETWR", "VBAK.WAERK"] and .unit_map == "currency")
' work/manifest.json >/dev/null
cmp target/manifest.json work/manifest.json
# Reject a manifest whose displayed source no longer matches the executed rule.
jq '(.nodes["model.sap_graph.cp_vbak"].meta.hash.rules[] | select(.unit_map == "currency").source_fields) = ["VBAK.VBELN"]' \
  work/manifest.json >stale.json
if jq -e --slurpfile published work/published.json -f check-mappings.jq stale.json >stale.log 2>&1 ||
    ! grep -q 'Rules differ from gold' stale.log; then
  echo 'Expected stale manifest metadata to fail validation' >&2; exit 1
fi
jq -e '.counts.entities == 23 and .counts.links == 38' work/published.json >/dev/null
lake -c "
  select case when count(*) != 1 then error('Missing batch stock link or incorrect value') end
  from gold.links where left_id = 'BATCH1' and right_id = '1000'
    and link_type = 'https://hash.ai/@h/types/entity-type/stored-at/v/1'
    and (properties -> 'value' -> 'https://hash.ai/@h/types/property-type/stock-quantity/' ->> 'value')::int = 12;
  select case when count(*) != 2 then error('Missing eligible sales orders') end
  from gold.entities where entity_type = 'https://hash.ai/@h/types/entity-type/sales-order/v/1'
    and source_id in ('1000000001', '1000000002');
" >/dev/null

# Keep the connected example for frontend consumers, not the mutated replay.
mkdir handoff
cp work/{manifest.json,index.html} handoff/
lake -c "update bronze.vbak set netwr = 111.22 where vbeln = '1000000001';
         delete from bronze.vbak where vbeln = '1000000002';" >/dev/null
./demo.sh transform
# Invocation IDs, timestamps and incremental SQL vary. The mappings must not.
jq -e --slurpfile original handoff/manifest.json '
  def mappings: [.nodes[] | select(.meta.hash or .meta.hash_catalog) | {unique_id, meta}] | sort_by(.unique_id);
  mappings == ($original[0] | mappings)
' work/manifest.json >/dev/null
cp work/manifest.json before-manifest.json
lake -c "
  select case when count(*) != 1 or min(source_id) != '1000000001'
    or min((properties -> 'value' -> 'https://hash.ai/@h/types/property-type/net-value/' ->> 'value')::decimal(12,2))
       is distinct from 111.22 then error('Incorrect incremental order') end
  from gold.entities where entity_type = 'https://hash.ai/@h/types/entity-type/sales-order/v/1';
  select case when count(*) > 0 then error('Stale links after order deletion') end
  from gold.links where left_id = '1000000002' or right_id = '1000000002';
" >/dev/null

# A declared output omitted from the static refs must fail the dbt check,
# even if the remaining models would still build without it.
mv macros/export_models.sql original.sql
awk '!/edge_afko_yields_batch/' original.sql >macros/export_models.sql
if dbt check --profiles-dir . --select path:checks --no-send-anonymous-usage-stats \
  --no-version-check >check.log 2>&1 || ! grep -q 'mapped_outputs' check.log; then
  cat check.log >&2
  echo 'Expected an unregistered mapping to fail the projection check' >&2
  exit 1
fi
mv original.sql macros/export_models.sql

# Failure must not publish a candidate mapping over the last passing one.
cp work/published.json before.json
lake -c "alter table bronze.vbak drop column netwr" >/dev/null
if ./demo.sh transform >failure.log 2>&1 || ! grep -qi 'netwr' failure.log; then
  cat failure.log >&2
  echo 'Expected a missing NETWR column failure' >&2
  exit 1
fi
cmp before.json work/published.json
cmp before-manifest.json work/manifest.json
mkdir -p "$root/work/handoff"
cp handoff/{manifest.json,index.html} "$root/work/handoff/"
echo "SAP mapping and incremental checks passed. Open $root/work/handoff/index.html"
