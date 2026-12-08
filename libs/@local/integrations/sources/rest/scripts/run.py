# /// script
# requires-python = ">=3.14"
# dependencies = ["dlt[duckdb]>=1.30,<2", "pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Collects a vendor's tables from its live API into a local DuckDB file, twice, and checks the data.

    uv run run.py github --secret-from GITHUB_TOKEN --set owner=hashintel --set repo=hash

`--secret-from` names the environment variable that holds the tenant's token. `--set` gives the
tenant's values that fill the placeholders of the paths. `--since` is where the first collection
starts; without it, everything is collected. Only the source file is read: `vendor.yaml` is not. After the first collection
the script checks that no key repeats and counts, for each relation, the values that have no row
in the referenced table. The second collection shows what the cursors leave to fetch. Without
`--data-dir` the collected data is deleted when the script ends.
"""

import argparse
import os
import sys
import tempfile
import time
from pathlib import Path

import dlt
import yaml
from vendor import REST, shared

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from source import rest_source

DATASET = "collected"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("vendor")
    parser.add_argument(
        "--secret-from",
        required=True,
        metavar="VARIABLE",
        help="the environment variable that holds the token",
    )
    parser.add_argument("--set", action="append", default=[], metavar="NAME=VALUE", dest="scope")
    parser.add_argument("--since", help="where the first collection starts, as a timestamp")
    parser.add_argument("--tables", help="comma-separated table names; all tables when omitted")
    parser.add_argument("--data-dir", type=Path, help="keep the collected data in this folder")
    parser.add_argument(
        "--version", type=int, help="the version of the source file; the newest when omitted"
    )
    arguments = parser.parse_args()

    source_path = shared.source_path(REST / arguments.vendor, arguments.version)
    spec = yaml.safe_load(source_path.read_text())
    scope = dict(pair.split("=", 1) for pair in arguments.scope)
    missing = [name for name in shared.path_values(spec) if name not in scope]
    if missing:
        sys.exit(f"give {', '.join(missing)} with --set")
    key = os.environ.get(arguments.secret_from)
    if not key:
        sys.exit(f"set {arguments.secret_from} to a token")
    names = [table["name"] for table in spec["resources"] if "columns" in table]
    if arguments.tables:
        names = [name for name in names if name in arguments.tables.split(",")]
    print(f"collecting {source_path.name} for {scope}")

    with tempfile.TemporaryDirectory() as temporary:
        data = arguments.data_dir or Path(temporary)
        data.mkdir(parents=True, exist_ok=True)
        pipeline = dlt.pipeline(
            pipeline_name=f"sources_{spec['name']}",
            destination=dlt.destinations.duckdb(str(data / "data.duckdb")),
            dataset_name=DATASET,
            pipelines_dir=str(data / "pipelines"),
        )
        for number in (1, 2):
            source = rest_source(source_path, scope, key, arguments.since)
            chosen = [
                name
                for name, resource in source.resources.items()
                if resource.selected and resource.table_name in names
            ]
            source = source.with_resources(*chosen)
            for name in chosen:
                source.resources[name].apply_hints(
                    write_disposition={"disposition": "merge", "strategy": "upsert"}
                )
            started = time.monotonic()
            pipeline.run(source)
            normalized = pipeline.last_trace.last_normalize_info
            counts = normalized.row_counts if normalized else {}
            print(f"collection {number}: {time.monotonic() - started:.0f}s")
            for name in names:
                print(f"  {name:<30} {counts.get(name, 0):>6} rows")
            if number == 1:
                with pipeline.sql_client() as client:
                    shared.check_data(spec, names, client.execute_sql, DATASET)


if __name__ == "__main__":
    main()
