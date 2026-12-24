#!/usr/bin/env bash
# Run the pinned warehouse CLIs in isolation.
set -euo pipefail
cd "$(dirname "$0")"
# Match the repository-wide SQL lint job, including local runs without mise.
uvx --python 3.12 sqlfluff@4.5.0 lint --warn-unused-ignores .
# dbt-oss otherwise falls back to a DuckDB 1.5.4 ADBC driver on a clean
# runner. It cannot open the DuckLake metadata written by the 2.0.1 CLI.
duckdb_version=2.0.1
driver=$(mktemp -d)
trap 'rm -rf "$driver"' EXIT
bash driver.sh "$driver" "$duckdb_version"
if [[ $(uname -s) == Darwin ]]; then
  export DYLD_LIBRARY_PATH="$driver${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
else
  export LD_LIBRARY_PATH="$driver${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

uv run --no-project --isolated --python 3.12 \
  --with dbt-oss==2.0.15 --with "duckdb-cli==$duckdb_version" \
  -- bash -euo pipefail -c '
    dbt --version
    duckdb -no-agent --version
    ./test.sh
    ./graph/test.sh
  '
