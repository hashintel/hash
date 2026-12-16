"""Collects a vendor's tables from its live API into a local DuckDB file, twice, and checks the data.

Only the source file is read: `vendor.yaml` is not. The source file names the kind of API, and
that kind's fetcher builds the dlt source. After the first collection the tables are checked: no
key repeats, and for each reference the values that have no row in the referenced table are
counted. The second collection shows what the cursors leave to fetch. Without a data folder the
collected data is deleted when the step ends.
"""

import argparse
import importlib
import os
import sys
import tempfile
import time
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import dlt
import requests
import yaml
from dlt.extract import DltSource

from common import checks, selection, source_file
from common.connection import Connection
from common.vendor import VENDORS

DATASET = "collected"


def root_cause(error: BaseException) -> str:
    while inner := error.__cause__ or error.__context__:
        error = inner
    return " ".join(str(error).split())[:200]


@contextmanager
def counted(url: str) -> Generator[list[int]]:
    """Count the requests that are sent to the host of `url` while the block runs."""
    host = urlsplit(url).netloc
    sent = [0]
    send = requests.Session.send

    def counting(
        session: requests.Session, request: requests.PreparedRequest, **options: object
    ) -> requests.Response:
        if urlsplit(request.url).netloc == host:
            sent[0] += 1
        return send(session, request, **options)

    requests.Session.send = counting  # ty: ignore[invalid-assignment]
    try:
        yield sent
    finally:
        requests.Session.send = send


def pipeline_in(folder: Path, name: str) -> dlt.Pipeline:
    return dlt.pipeline(
        pipeline_name=name,
        destination=dlt.destinations.duckdb(str(folder / "data.duckdb")),
        dataset_name=DATASET,
        pipelines_dir=str(folder / "pipelines"),
    )


def collect(source: DltSource, tables: list[str], pipeline: dlt.Pipeline) -> dict[str, int]:
    """Collect `tables` of `source` with `pipeline` and return the rows written to each."""
    chosen = [
        name
        for name, resource in source.resources.items()
        if resource.selected and resource.table_name in tables
    ]
    source = source.with_resources(*chosen)
    for name in chosen:
        source.resources[name].apply_hints(
            write_disposition={"disposition": "merge", "strategy": "upsert"}
        )
    pipeline.run(source)
    trace = pipeline.last_trace
    normalized = trace.last_normalize_info if trace else None
    counts = normalized.row_counts if normalized else {}
    return {name: counts.get(name, 0) for name in tables}


def selected(arguments: argparse.Namespace) -> tuple[int | None, tuple[str, ...] | None]:
    """Return the version of the source file and the paths that the arguments select."""
    if arguments.selection is None:
        select = tuple(arguments.select.split(",")) if arguments.select else None
        return arguments.version, select
    held = selection.Selection.load(arguments.selection)
    if held.source != arguments.vendor:
        sys.exit(f"{arguments.selection.name} is a selection of {held.source}")
    return arguments.version or held.version, held.select


def main(arguments: argparse.Namespace) -> None:
    version, select = selected(arguments)
    source_path = source_file.source_path(VENDORS / arguments.vendor, version)
    spec = yaml.safe_load(source_path.read_text())
    try:
        stored = selection.plan(spec, select)
    except selection.InvalidSelectionError as error:
        sys.exit(f"invalid selection: {error}")
    fetcher = importlib.import_module(f"kinds.{spec['x-api']}.fetcher")

    values = dict(pair.split("=", 1) for pair in arguments.values)
    missing = [name for name in source_file.path_values(spec) if name not in values]
    if missing:
        sys.exit(f"give {', '.join(missing)} with --set")
    secret = os.environ.get(arguments.secret_from)
    if not secret:
        sys.exit(f"set {arguments.secret_from} to the tenant's key or token")
    connection = Connection(secret=secret, values=values, since=arguments.since, select=select)

    names = [table["name"] for table in spec["resources"] if table["name"] in stored.tables]
    groups = fetcher.groups(spec, names)
    client = spec["client"]
    print(f"collecting {source_path.name}" + (f" for {values}" if values else ""))
    if select is not None:
        fetched_only = sorted(stored.lists - stored.tables)
        print(f"selected: {', '.join(select)}")
        print(f"stored: {', '.join(names)}")
        print(f"fetched and not stored: {', '.join(fetched_only) or 'none'}")

    with tempfile.TemporaryDirectory() as temporary:
        data = arguments.data_dir or Path(temporary)
        data.mkdir(parents=True, exist_ok=True)
        failed: dict[str, str] = {}
        for number in (1, 2):
            rows, started = 0, time.monotonic()
            with counted(client.get("base_url") or client["url"]) as sent:
                for group in groups:
                    if group[0] in failed:
                        continue
                    # A group has its own pipeline, so that its cursors are kept by themselves.
                    suffix = f"_{group[0]}" if len(groups) > 1 else ""
                    pipeline = pipeline_in(data, f"sources_{spec['name']}{suffix}")
                    try:
                        source = fetcher.source(source_path, connection)
                        counts = collect(source, group, pipeline)
                    except Exception as error:  # ruff: ignore[blind-except]
                        failed[group[0]] = root_cause(error)
                        print(f"  {', '.join(group)}: FAILED: {failed[group[0]]}")
                        continue
                    for name, count in counts.items():
                        print(f"  {name:<30} {count:>6} rows")
                        rows += count
            seconds = time.monotonic() - started
            print(f"collection {number}: {rows} rows, {sent[0]} requests, {seconds:.0f}s")
            if number == 1:
                loaded = [name for group in groups if group[0] not in failed for name in group]
                print(f"{len(loaded)} of {len(names)} tables loaded")
                # dlt's SQL client leaves its block as any context manager does.
                with pipeline_in(data, "sources_check").sql_client() as sql:  # ty: ignore[invalid-context-manager]
                    checks.check_data(spec, loaded, stored, sql.execute_sql, DATASET)
