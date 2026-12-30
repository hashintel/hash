#!/usr/bin/env bash
# Export publicly readable schemas, not records, ownership or provenance.
set -euo pipefail
port=${HASH_GRAPH_HTTP_PORT:-4000}
[[ $port =~ ^[0-9]+$ ]] || { echo 'Expected a local Graph port' >&2; exit 2; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
# Use one transaction-time instant across all pages and all three queries.
instant=$(date -u +%Y-%m-%dT%H:%M:%SZ)
for kind in data property entity; do
  field=${kind}Types
  cursor=''
  while :; do
    jq -n --arg instant "$instant" --arg cursor "$cursor" '{
      filter: {all: []}, limit: 500,
      temporalAxes: {
        pinned: {axis: "transactionTime", timestamp: $instant},
        variable: {axis: "decisionTime", interval: {start: null, end: null}}
      }
    } + (if $cursor == "" then {} else {after: $cursor} end)' |
      curl -q --fail --silent --show-error --noproxy '*' --max-time 60 \
        -H 'Content-Type: application/json' --data-binary @- \
        "http://127.0.0.1:$port/$kind-types/query" >"$tmp/page.json"
    jq -c --arg field "$field" '.[$field][].schema' "$tmp/page.json" >>"$tmp/$field.jsonl"
    cursor=$(jq -r '.cursor // empty' "$tmp/page.json")
    [[ -n $cursor ]] || break
    if grep -Fqx -- "$cursor" "$tmp/cursors" 2>/dev/null; then
      echo "Graph repeated a cursor: $cursor" >&2
      exit 1
    fi
    printf '%s\n' "$cursor" >>"$tmp/cursors"
  done
done
jq -nS --slurpfile dataTypes "$tmp/dataTypes.jsonl" \
  --slurpfile propertyTypes "$tmp/propertyTypes.jsonl" --slurpfile entityTypes "$tmp/entityTypes.jsonl" '
  # The Graph serializes required properties from an unordered set.
  def schemas: map(if has("required") then .required |= sort else . end) | sort_by(."$id") |
    if any(.[]; (."$id" | type) != "string") or length != (unique_by(."$id") | length)
    then error("Missing or duplicate schema ID") else . end;
  if ($dataTypes | length) == 0 then error("Graph returned no data types") else
    {dataTypes: ($dataTypes | schemas), propertyTypes: ($propertyTypes | schemas), entityTypes: ($entityTypes | schemas)}
  end'
