#!/usr/bin/env bash
set -euo pipefail

root=$(cd "$(dirname "$0")" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp -R "$root/examples/aviation" "$work/external project"
cp -R "$root/packages" "$root/profiles.yml" "$root/verify.sh" "$work/"
cd "$work"
project='external project'

expect_failure() {
  if ./verify.sh "$project" >report 2>&1 || ! grep -Fq "$1" report; then
    cat report >&2
    echo "Expected verification failure containing: $1" >&2
    exit 1
  fi
  echo "Rejected: $1"
}

./verify.sh "$project"
schema="$project/models/schema.yml"
original="$root/examples/aviation/models/schema.yml"
awk '!/entity_type:/' "$original" >"$schema"
expect_failure 'Missing hash.entity_type'
awk '{sub(/key: source_id/, "key: missing"); print}' "$original" >"$schema"
expect_failure 'Identity must reference a declared column'
awk '{sub(/model: airfields/, "model: missing"); print}' "$original" >"$schema"
expect_failure 'Endpoint must reference an entity output'
awk '!/property_type:/' "$original" >"$schema"
expect_failure 'Expected one mapping per declared property column'
cp "$original" "$schema"
mv "$project/models/outputs" "$project/models/intermediate"
expect_failure 'Expected at least one enabled model'
mv "$project/models/intermediate" "$project/models/outputs"
mv packages/hash_checks/checks/hash_properties.sql .
expect_failure 'Missing or unsuccessful mandatory check: hash_properties'
