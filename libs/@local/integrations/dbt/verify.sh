#!/usr/bin/env bash
# Metadata only. Run untrusted projects inside a sandbox, not on the host.
set -euo pipefail

if [[ $# != 1 || ! -f "$1/dbt_project.yml" ]]; then
  echo 'Usage: verify.sh <dbt-project-directory>' >&2
  exit 2
fi

root=$(cd "$(dirname "$0")" && pwd -P)
project=$(cd "$1" && pwd -P)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Keep the expected inventory independent of package discovery. dbt can exit
# successfully even if the package is missing and zero checks were found.
required=(hash_outputs hash_identities hash_properties)

env -i PATH="$PATH" HOME="$work" dbt check \
  --project-dir "$project" --packages-install-path "$root/packages" \
  --profiles-dir "$root" --profile hash_verify \
  --target-path "$work/target" --log-path "$work/logs" \
  --no-send-anonymous-usage-stats --no-version-check --write-json

for check in "${required[@]}"; do
  if ! jq -e --arg id "check.hash_checks.$check" \
    '[.results[] | select(.unique_id == $id) | .status] == ["pass"]' \
    "$work/target/run_results.json" >/dev/null; then
    echo "Missing or unsuccessful mandatory check: $check" >&2
    exit 1
  fi
done
