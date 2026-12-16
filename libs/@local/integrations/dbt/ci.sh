#!/usr/bin/env bash
# Install only the pinned CLIs in a disposable tool environment, not a Python project.
set -euo pipefail
cd "$(dirname "$0")"
# dbt-oss otherwise falls back to a DuckDB 1.5.4 ADBC driver on a clean
# runner. It cannot open the DuckLake metadata written by the 2.0.1 CLI.
duckdb_version=2.0.1
driver=$(mktemp -d)
trap 'rm -rf "$driver"' EXIT
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) platform=linux-amd64; sha=e25502612fed533a243b61f23a2a574daad030e7e88906222a5f0ab30d06769e ;;
  Linux-aarch64) platform=linux-arm64; sha=811e8b4d0226f5e531f583aadc798070ffb33b350e3823be563a2ebeb2c68593 ;;
  Darwin-*) platform=osx-universal; sha=9a4be5a2a31ad5bb8c92bf37f18d59b9c10a79b392d7848cabd6eb2e05837449 ;;
  *) echo 'Unsupported DuckDB driver platform' >&2; exit 1 ;;
esac
curl -fsSL --retry 3 -o "$driver/duckdb.tar.gz" \
  "https://github.com/duckdb/duckdb/releases/download/v$duckdb_version/duckdb-shared-libs-$platform.tar.gz"
if [[ $platform == osx-* ]]; then
  (cd "$driver" && echo "$sha  duckdb.tar.gz" | shasum -a 256 -c - && tar -xzf duckdb.tar.gz libduckdb.dylib)
  export DYLD_LIBRARY_PATH="$driver${DYLD_LIBRARY_PATH:+:$DYLD_LIBRARY_PATH}"
else
  (cd "$driver" && echo "$sha  duckdb.tar.gz" | sha256sum -c - && tar -xzf duckdb.tar.gz libduckdb.so)
  export LD_LIBRARY_PATH="$driver${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
fi

uv run --no-project --isolated --python 3.12 \
  --with dbt-oss==2.0.15 --with "duckdb-cli==$duckdb_version" \
  -- bash -euo pipefail -c '
    dbt --version
    duckdb -no-agent --version
    ./test.sh
    ./sap-demo/fixture.sh
  '
