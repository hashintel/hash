"""Compares what each node of a source file collects alone with what the whole collects.

A vendor is collected once with everything selected, from its live API, and the vendor's answers
are kept in memory. Then every node of the tree is collected alone, from the kept answers: the
vendor is not asked again, so the data cannot change in between. To keep it quick, only the first
rows of every list are collected. Three things have to hold:

- every row that a node collects alone is a row of the whole, with the same values;
- the nodes that fill a table give, together, every row that the whole holds of it;
- a node alone sends no request that the whole did not send.

`compare.yaml` names the tenant each vendor is compared with. A vendor whose key is not set is
skipped. The collected data is deleted when the step ends, and only counts are printed.
"""

import argparse
import importlib
import os
import tempfile
from collections.abc import Callable, Generator
from contextlib import contextmanager
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import dlt
import requests
import yaml
from dlt.extract import DltSource
from requests.hooks import default_hooks, dispatch_hook

from common import run, selection, source_file
from common.connection import Connection
from common.vendor import VENDORS, folder_of, vendor_names

TENANTS = VENDORS.parent / "compare.yaml"
WHOLE = "whole"

Key = tuple[str | None, str | None, str | None]


class NotKeptError(Exception):
    """A node alone sent a request that the whole did not send."""


@dataclass
class Answers:
    """The vendor's answers to the requests of the whole collection, by request."""

    host: str
    kept: dict[Key, requests.Response] = field(default_factory=dict)
    sent: int = 0
    """The requests that the block running now sent or was served."""
    not_kept: list[str] = field(default_factory=list)
    """The paths of the requests of the block running now that have no kept answer."""
    asked: list[str] = field(default_factory=list)
    """The requests of the block running now, each as its path with its parameters."""

    @contextmanager
    def during(
        self,
        *,
        keep: bool,
        ask: bool = False,
        shrink: Callable[[requests.Response], requests.Response] | None = None,
    ) -> Generator[None]:
        """Keep the vendor's answers while the block runs, or serve the kept ones.

        With `ask`, a request without a kept answer is sent to the vendor and its answer is kept.
        With `shrink`, an answer of the vendor is kept and served as that function returns it.
        """
        send = requests.Session.send
        self.sent, self.not_kept, self.asked = 0, [], []

        def answering(
            session: requests.Session, request: requests.PreparedRequest, **options: object
        ) -> requests.Response:
            if urlsplit(request.url).netloc != self.host:
                return send(session, request, **options)
            self.sent += 1
            self.asked.append(request.path_url)
            body = request.body.decode() if isinstance(request.body, bytes) else request.body
            key = (request.method, request.url, body if isinstance(body, str) else None)
            # A hook can refuse an answer, such as a 404 that the source file ignores. The hooks
            # run here, so that such an answer is kept and served like any other.
            hooks, request.hooks = request.hooks, default_hooks()
            try:
                if keep or (ask and key not in self.kept):
                    answer = send(session, request, **options)
                    self.kept[key] = shrink(answer) if shrink else answer
                elif key not in self.kept:
                    self.not_kept.append(str(urlsplit(request.url).path))
                    raise NotKeptError(urlsplit(request.url).path)
            finally:
                request.hooks = hooks
            return dispatch_hook("response", hooks, self.kept[key], **options)

        requests.Session.send = answering  # ty: ignore[invalid-assignment]
        try:
            yield
        finally:
            requests.Session.send = send


@dataclass(frozen=True)
class Collected:
    """One collection into a dataset: the tables that failed, and the requests it took."""

    dataset: str
    failed: dict[str, str]
    requests: int
    not_kept: list[str]


def first(rows: int) -> Callable[[object], bool]:
    """Return a filter that lets the first `rows` rows through."""
    left = [rows]

    def within(_row: object) -> bool:
        left[0] -= 1
        return left[0] >= 0

    return within


def cut(source: DltSource, rows: int) -> None:
    """Cut every list of `source` that is not read per row of another to its first `rows` rows.

    dlt stops a list after the page that reaches the limit and does not trim that page, so the
    rows past the limit are dropped here. What is read per row follows from the rows that stay.
    """
    for resource in source.resources.values():
        if not resource.is_transformer:
            resource.add_limit(rows, count_rows=True).add_filter(first(rows))


@dataclass(frozen=True)
class Subject:
    """A source file and the tenant it is compared with."""

    path: Path
    spec: dict
    connection: Connection
    folder: Path
    limit: int

    def collect(self, dataset: str, select: tuple[str, ...] | None, answers: Answers) -> Collected:
        """Collect what `select` ticks into `dataset`, each group of tables with its own pipeline."""
        fetcher = importlib.import_module(f"kinds.{self.spec['x-api']}.fetcher")
        connection = replace(self.connection, select=select)
        stored = selection.plan(self.spec, select)
        names = [
            name for table in self.spec["resources"] if (name := table["name"]) in stored.tables
        ]
        failed: dict[str, str] = {}
        with answers.during(keep=dataset == WHOLE):
            for group in fetcher.groups(names):
                pipeline = dlt.pipeline(
                    pipeline_name=f"{dataset}_{group[0]}",
                    destination=dlt.destinations.duckdb(str(self.folder / "data.duckdb")),
                    dataset_name=dataset,
                    pipelines_dir=str(self.folder / "pipelines"),
                )
                try:
                    source = fetcher.source(self.path, connection)
                    cut(source, self.limit)
                    run.collect(source, group, pipeline)
                except Exception as error:  # ruff: ignore[blind-except]
                    failed.update(dict.fromkeys(group, run.root_cause(error)))
            return Collected(dataset, failed, answers.sent, list(answers.not_kept))

    def rows(self, table: str, datasets: list[str]) -> str | None:
        """Return the SQL for the rows of `table` in `datasets`, in the declared columns.

        A table without rows is not created at the destination, so a dataset can lack the table
        or a column of it. None is returned when no dataset holds the table.
        """
        declared = next(held for held in self.spec["resources"] if held["name"] == table)
        columns = [
            name for name, column in declared["columns"].items() if not column.get("hard_delete")
        ]
        selects = []
        for dataset in datasets:
            existing = {
                row[0]
                for row in self.execute(
                    "select column_name from information_schema.columns "
                    f"where table_schema = '{dataset}' and table_name = '{table}'"
                )
            }
            if existing:
                held = ", ".join(
                    f'"{name}"' if name in existing else f'null as "{name}"' for name in columns
                )
                selects.append(f"select {held} from {dataset}.{table}")
        return " union ".join(selects) if selects else None

    def differing(self, table: str, dataset: str) -> list[str]:
        """Return the columns in which a row of `dataset` differs from the whole's row of its key."""
        declared = next(held for held in self.spec["resources"] if held["name"] == table)
        key = declared["primary_key"]
        same_key = " and ".join(
            f'part."{name}" = whole."{name}"' for name in (key if isinstance(key, list) else [key])
        )
        in_both = [
            row[0]
            for row in self.execute(
                "select column_name from information_schema.columns "
                f"where table_name = '{table}' and table_schema in ('{dataset}', '{WHOLE}') "
                "group by column_name having count(*) = 2"
            )
            if row[0] in declared["columns"]
        ]
        counts = ", ".join(
            f'count(*) filter (where part."{name}" is distinct from whole."{name}")'
            for name in in_both
        )
        # The statement is built from the table and column names of our own source files, and
        # it queries the local DuckDB file of the comparison.
        # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query
        found = self.execute(
            f"select {counts} from {dataset}.{table} part join {WHOLE}.{table} whole on {same_key}"
        )[0]
        return [name for name, count in zip(in_both, found, strict=True) if count]

    def count(self, rows: str | None, without: str | None = None) -> int:
        """Return how many of `rows` there are, without those that are also in `without`."""
        if rows is None:
            return 0
        if without is not None:
            rows = f"({rows}) except ({without})"
        # The statement is built from the table and column names of our own source files, and
        # it queries the local DuckDB file of the comparison.
        # nosemgrep: python.sqlalchemy.security.sqlalchemy-execute-raw-query.sqlalchemy-execute-raw-query, python.lang.security.audit.formatted-sql-query.formatted-sql-query
        return self.execute(f"select count(*) from ({rows})")[0][0]

    def execute(self, statement: str) -> list[Any]:
        pipeline = dlt.pipeline(
            pipeline_name="compare",
            destination=dlt.destinations.duckdb(str(self.folder / "data.duckdb")),
            dataset_name=WHOLE,
            pipelines_dir=str(self.folder / "pipelines"),
        )
        # dlt's SQL client leaves its block as any context manager does.
        with pipeline.sql_client() as sql:  # ty: ignore[invalid-context-manager]
            return list(sql.execute_sql(statement) or [])


def tenant(name: str, spec: dict) -> Connection | str:
    """Return the tenant that `compare.yaml` names for a vendor, or why there is none."""
    held = yaml.safe_load(TENANTS.read_text()).get(name)
    if held is None:
        return f"{TENANTS.name} names no tenant"
    secret = os.environ.get(held["secret_from"])
    if not secret:
        return f"{held['secret_from']} is not set"
    values = {key: str(value) for key, value in held.get("values", {}).items()}
    missing = [value for value in source_file.path_values(spec) if value not in values]
    if missing:
        return f"{TENANTS.name} gives no {', '.join(missing)}"
    return Connection(secret=secret, values=values)


def issues_of(name: str, version: int | None, rows: int) -> int | None:
    """Compare every node of a vendor's source file with the whole and return the issues found.

    None is returned for a vendor that is skipped.
    """
    path = source_file.source_path(folder_of(name), version)
    spec = yaml.safe_load(path.read_text())
    connection = tenant(name, spec)
    if isinstance(connection, str):
        print(f"{name}: skipped, {connection}")
        return None
    client = spec["client"]
    answers = Answers(host=urlsplit(client.get("base_url") or client["url"]).netloc)
    nodes = [node for node in selection.nodes(spec) if node.stored]
    issues = 0

    with tempfile.TemporaryDirectory() as temporary:
        subject = Subject(path, spec, connection, Path(temporary), rows)
        print(f"{name}: collecting the first {rows} rows of every list", flush=True)
        whole = subject.collect(WHOLE, None, answers)
        tables = sorted({node.table for node in nodes} - whole.failed.keys())
        held = {table: subject.count(subject.rows(table, [WHOLE])) for table in tables}
        print(
            f"  the whole: {sum(held.values())} rows in {len(tables)} tables, "
            f"{whole.requests} requests",
            flush=True,
        )
        for table, error in whole.failed.items():
            print(f"  {table}: not compared, the whole failed: {error}")

        parts: dict[str, list[str]] = {}
        for number, node in enumerate(nodes):
            if node.table in whole.failed:
                continue
            part = subject.collect(f"part_{number}", (node.path,), answers)
            parts.setdefault(node.table, []).append(part.dataset)
            alone = subject.rows(node.table, [part.dataset])
            rows = subject.count(alone)
            foreign = subject.count(alone, without=subject.rows(node.table, [WHOLE]))
            found = []
            if part.failed and not part.not_kept:
                found.append(f"failed: {next(iter(part.failed.values()))}")
            if part.not_kept:
                found.append(
                    f"{len(part.not_kept)} requests that the whole did not send, "
                    f"first {part.not_kept[0]}"
                )
            if foreign:
                columns = ", ".join(subject.differing(node.table, part.dataset)) or "the key"
                found.append(f"{foreign} rows that the whole holds otherwise, in {columns}")
            issues += len(found)
            verdict = "; ".join(found) if found else "all in the whole"
            print(
                f"  {node.path:<46} {rows:>6} rows, {part.requests:>4} requests: {verdict}",
                flush=True,
            )

        for table in tables:
            together = subject.rows(table, parts.get(table, []))
            lacking = subject.count(subject.rows(table, [WHOLE]), without=together)
            if lacking:
                issues += 1
                print(f"  {table}: {lacking} rows of the whole come from no node alone")
    compared = sum(len(datasets) for datasets in parts.values())
    print(f"{name}: {compared} of {len(nodes)} nodes compared with the whole, {issues} issues")
    return issues


def main(arguments: argparse.Namespace) -> None:
    names = [arguments.vendor] if arguments.vendor else vendor_names()
    found = [issues_of(name, arguments.version, arguments.rows) for name in names]
    if any(found):
        raise SystemExit(1)
    if all(issues is None for issues in found):
        raise SystemExit("no vendor was compared")
