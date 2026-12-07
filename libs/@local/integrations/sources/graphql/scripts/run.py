# /// script
# requires-python = ">=3.14"
# dependencies = ["dlt[duckdb]>=1.30,<2", "graphql-core>=3.2,<4", "pyyaml>=6,<7"]
# ///
"""Collects a vendor's tables from its live API into a local DuckDB file, twice, and checks the data.

    uv run run.py linear
    uv run run.py linear --tables issues,users --data-dir /tmp/linear

Each table is collected by itself, so a table the key cannot read is reported and the others
still load. After the first collection the script checks that no id repeats and counts, for each
relation, the ids that have no row in the referenced table. The second collection shows what the
cursor leaves to fetch. Without `--data-dir` the collected data is deleted when the script ends.
"""

import argparse
import os
import sys
import tempfile
import time
from pathlib import Path

import dlt
import yaml
from vendor import Vendor

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from source import Post, graphql_source, http_post

DATASET = "collected"


def root_cause(error: BaseException) -> str:
    while error.__cause__ or error.__context__:
        error = error.__cause__ or error.__context__
    return " ".join(str(error).split())[:200]


def collect(table: str, source_path: Path, post: Post, folder: Path) -> tuple[int, int, float]:
    """Collect `table` and return the rows written, the requests made and the seconds taken."""
    requests_made = 0

    def counting(query: str, variables: dict) -> dict:
        nonlocal requests_made
        requests_made += 1
        return post(query, variables)

    pipeline = dlt.pipeline(
        pipeline_name=f"sources_{table}",
        destination=dlt.destinations.duckdb(str(folder / "data.duckdb")),
        dataset_name=DATASET,
        pipelines_dir=str(folder / "pipelines"),
    )
    source = graphql_source(source_path, counting).with_resources(table)
    source.resources[table].apply_hints(
        write_disposition={"disposition": "merge", "strategy": "upsert"}
    )
    started = time.monotonic()
    pipeline.run(source)
    normalized = pipeline.last_trace.last_normalize_info
    rows = normalized.row_counts.get(table, 0) if normalized else 0
    return rows, requests_made, time.monotonic() - started


def check_data(spec: dict, loaded: list[str], folder: Path) -> None:
    """Print the tables with a repeated id and the relations with ids that have no row."""
    pipeline = dlt.pipeline(
        pipeline_name="sources_check",
        destination=dlt.destinations.duckdb(str(folder / "data.duckdb")),
        dataset_name=DATASET,
        pipelines_dir=str(folder / "pipelines"),
    )
    with pipeline.sql_client() as client:
        existing = {
            row[0]
            for row in client.execute_sql(
                f"select table_name from information_schema.tables where table_schema = '{DATASET}'"
            )
        }
        repeated = [
            name
            for name in loaded
            if name in existing
            and client.execute_sql(f"select count(*) - count(distinct id) from {name}")[0][0]
        ]
        print("tables with a repeated id:", repeated or "none")
        checked = with_row = without_row = not_checked = 0
        for table in spec["resources"]:
            for reference in table.get("x-references", []):
                target, column = reference["referenced_table"], reference["columns"][0]
                if table["name"] not in existing or target not in existing:
                    not_checked += 1
                    continue
                values, missing = client.execute_sql(
                    f"select count({column}), count(*) filter (where {column} is not null "
                    f"and {column} not in (select id from {target})) from {table['name']}"
                )[0]
                checked += 1
                with_row += values - missing
                without_row += missing
                if missing:
                    print(
                        f"  {table['name']}.{column} -> {target}: {missing} of {values} ids have no row"
                    )
        print(f"relations checked: {checked}, ids with a row: {with_row}, without: {without_row}")
        print(f"relations not checked, because a table has no rows or failed: {not_checked}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("vendor")
    parser.add_argument("--tables", help="comma-separated table names; all tables when omitted")
    parser.add_argument("--data-dir", type=Path, help="keep the collected data in this folder")
    parser.add_argument(
        "--version", type=int, help="the version of the source file; the newest when omitted"
    )
    arguments = parser.parse_args()

    vendor = Vendor.load(arguments.vendor)
    settings = vendor.settings
    source_path = vendor.source_path(arguments.version)
    spec = yaml.safe_load(source_path.read_text())
    print(f"collecting {source_path.name}")
    key = os.environ.get(settings["key_variable"])
    if not key:
        sys.exit(f"set {settings['key_variable']} to an API key")
    post = http_post(settings["url"], settings["authorization"].replace("{key}", key))
    names = [table["name"] for table in spec["resources"]]
    if arguments.tables:
        names = [name for name in names if name in arguments.tables.split(",")]

    with tempfile.TemporaryDirectory() as temporary:
        data = arguments.data_dir or Path(temporary)
        data.mkdir(parents=True, exist_ok=True)
        failed: dict[str, str] = {}
        totals = [0, 0, 0.0]
        for number in (1, 2):
            print(f"collection {number}")
            for name in names:
                if name in failed:
                    continue
                try:
                    rows, requests_made, seconds = collect(name, source_path, post, data)
                except Exception as error:  # ruff: ignore[blind-except]
                    failed[name] = root_cause(error)
                    print(f"  {name:<22} FAILED: {failed[name]}")
                    continue
                print(f"  {name:<22} {rows:>6} rows, {requests_made:>3} requests, {seconds:>5.1f}s")
                if number == 1:
                    totals = [totals[0] + rows, totals[1] + requests_made, totals[2] + seconds]
            if number == 1:
                loaded = [name for name in names if name not in failed]
                print(
                    f"{len(loaded)} of {len(names)} tables loaded: {totals[0]} rows, "
                    f"{totals[1]} requests, {totals[2]:.0f}s"
                )
                check_data(spec, loaded, data)


if __name__ == "__main__":
    main()
