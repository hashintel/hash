# Read the dbt manifest, not a second frontend format. Match even mappings
# without sample rows against the actual, tested gold tables.
def require(ok; why): if ok then . else error(why) end;
def normalized: map(with_entries(select(.value != null))) | sort_by(.model_id, .role, .property_type);
. as $dbt |
$published[0] as $gold |
[.nodes[] | select(.resource_type == "model" and .package_name == $dbt.metadata.project_name)] as $models |
[$models[] | select(.meta.hash != null)] as $mapped |
[$models[].meta.hash_catalog | select(. != null)] as $catalogs |
require(($catalogs | length) == 1; "Expected one ontology catalog") |
$catalogs[0] as $catalog |
($catalog.types | map({key: .["$id"], value: .}) | from_entries) as $types |
require($types == $gold.types and ($catalog.types | length) == $gold.counts.ontology; "Ontology differs from gold") |
require(([$mapped[].meta.hash.rules[]] | normalized) == ($gold.rules | normalized); "Rules differ from gold") |
require(all($catalog.units[]; $types[.type_id].kind == "dataType"); "Unknown unit type") |
require(all($models[]; .compiled_code != null and all(.depends_on.nodes[]; $dbt.nodes[.] != null or $dbt.sources[.] != null)); "Incomplete dbt graph") |
def inherited: recurse(.allOf[]?["$ref"] | $types[.]);
def sap_sources: [recurse(.depends_on.nodes[]? | $dbt.nodes[.] // $dbt.sources[.]) |
  select(.source_name == "sap") | .name | ascii_upcase] | unique;
$mapped[] | . as $node | .name as $id | .meta.hash as $output | $output.rules as $rules |
$types[$output.entity_type] as $type |
require($type.kind == "entityType" and all($rules[]; .model_id == $id and .kind == $output.kind and .entity_type == $output.entity_type);
  "\($id): inconsistent output type") |
if $output.kind == "link" then
  require([$rules[] | select(.role != "property") | .role] == ["left", "right"]; "\($id): missing endpoints") |
  require(any($types[$rules[0].endpoint_type].links[$output.entity_type].items.oneOf[]?; .["$ref"] == $rules[1].endpoint_type);
    "\($id): invalid link direction or target")
else
  require($output.kind == "entity" and [$rules[] | select(.role != "property") | .role] == ["identity"]; "\($id): missing identity")
end |
(sap_sources) as $sources |
(if $output.kind == "entity" then "projected_entities" else "projected_links" end) as $projection_name |
$dbt.nodes["model.\($node.package_name).\($projection_name)"] as $projection |
require(($projection.depends_on.nodes | index($node.unique_id)) != null; "\($id): missing projection") |
$rules[] | . as $rule |
require(([.source_fields[] | split(".")[0]] - $sources) == []; "\($id): source outside dbt lineage") |
require((.source_fields | length) > 0 or .derivation == "Constant" or .derivation == "Unavailable in mock";
  "\($id): unexplained source") |
require(($projection.compiled_code | contains($rule.value_sql)) and ($projection.compiled_code | contains($rule.data_type_sql // ""));
  "\($id): rule differs from compiled projection") |
select(.role == "property") |
require(any($type | inherited | .properties[]?; .["$ref"] == $rule.property_type);
  "\($id): property not declared by type: \(.property_type)") |
(if .unit_map then [$catalog.units[] | select(.family == $rule.unit_map) | .type_id] else [.data_type] end) as $ids |
require(($ids | length) > 0 and ($ids - [$types[.property_type].oneOf[]["$ref"]]) == []
  and all($ids[]; $types[.].kind == "dataType"); "\($id): invalid data type for \(.property_type)") |
true
