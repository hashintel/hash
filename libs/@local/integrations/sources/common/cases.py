"""Runs the cases of a vendor: one collection each, from answers that the vendor once gave.

A case is a file in `vendors/<name>/cases`. It names the state a collection starts with, the
time it runs at, and what it has to do: the requests it sends, the rows it writes and the state
it leaves. With `again` it names a second collection, which starts from what the first left. The vendor's answers are in a file beside the cases, as they were recorded from the
vendor's API, and a case is collected from them. It needs no key and asks nobody.

With `--record`, a request that has no recorded answer is sent to the vendor and its answer is
kept. That is how the answers of a new case are read, and how they are read again after the
vendor's API changed. What a case expects is written by a person and is never recorded.

A vendor's `cases/shrink.py` makes an answer smaller before it is kept, and takes out what
must not be stored. The collection that records reads the shrunk answer as well, so it asks
only for what the shrunk answers lead to, and the answer as the vendor gave it is written
nowhere.
"""

import argparse
import fnmatch
import importlib
import importlib.util
import json
import os
import sys
import tempfile
from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import starmap
from pathlib import Path
from typing import Any
from unittest import mock
from urllib.parse import urlsplit

import requests
import yaml
from dlt.destinations.exceptions import DatabaseException, DatabaseUndefinedRelation

from common import run, selection, source_file
from common.compare import Answers
from common.connection import Connection
from common.vendor import folder_of, vendor_names

type Json = Any

ANSWERS = "answers.json"


def answer_of(held: dict[str, Json]) -> requests.Response:
    """Return the answer that a recorded entry holds, as the HTTP client returns one."""
    answer = requests.Response()
    answer.status_code = int(held["status"])
    answer.url = str(held["url"])
    answer.encoding = "utf-8"
    if "json" in held:
        answer.headers["Content-Type"] = "application/json; charset=utf-8"
        text = json.dumps(held["json"], ensure_ascii=False, separators=(",", ":"))
    else:
        text = str(held["text"])
    answer._content = text.encode()  # ruff: ignore[private-member-access]
    if held.get("link"):
        # Where the next part of a list is, for a vendor that says so in a header.
        answer.headers["Link"] = str(held["link"])
    answer.request = requests.Request(
        str(held["method"]), str(held["url"]), data=held["body"]
    ).prepare()
    return answer


def shrinking(folder: Path) -> Callable[[requests.Response], requests.Response] | None:
    """Return the function that shrinks an answer as the vendor's `shrink.py` says, if it has one.

    `shrink.py` holds `shrink`, which takes the path of a request and the JSON of its answer and
    returns the JSON to keep. An answer that reports a failure is kept as it is.
    """
    file = folder / "shrink.py"
    if not file.exists():
        return None
    found = importlib.util.spec_from_file_location(f"{folder.parent.name}_shrink", file)
    if found is None or found.loader is None:
        raise ImportError(f"{file} cannot be loaded")
    module = importlib.util.module_from_spec(found)
    found.loader.exec_module(module)

    def shrunk(answer: requests.Response) -> requests.Response:
        if not answer.ok:
            return answer
        request = answer.request
        body = request.body.decode() if isinstance(request.body, bytes) else request.body
        return answer_of({
            "method": request.method,
            "url": request.url,
            "body": body,
            "status": answer.status_code,
            "json": module.shrink(urlsplit(request.url).path, answer.json()),
            "link": answer.headers.get("Link"),
        })

    return shrunk


@dataclass
class Recorded:
    """The answers of a vendor that the cases of one file are collected from."""

    path: Path
    answers: Answers
    dates: dict[tuple, str] = field(default_factory=dict)
    """The day each answer was recorded, by its request."""

    @classmethod
    def load(cls, path: Path, host: str) -> Recorded:
        answers = Answers(host=host)
        dates = {}
        for held in (
            json.loads(path.read_text(encoding="utf-8"))["answers"] if path.exists() else []
        ):
            key = (held["method"], held["url"], held["body"])
            answers.kept[key] = answer_of(held)
            dates[key] = held["recorded"]
        return cls(path, answers, dates)

    def save(self) -> int:
        """Write the answers and return how many of them are new."""
        today = datetime.now(UTC).date().isoformat()
        new = [key for key in self.answers.kept if key not in self.dates]
        self.dates.update(dict.fromkeys(new, today))
        entries = []
        for key in sorted(self.answers.kept, key=lambda key: tuple(part or "" for part in key)):
            method, url, body = key
            answer = self.answers.kept[key]
            entry = {
                "recorded": self.dates[key],
                "method": method,
                "url": url,
                "body": body,
                "status": answer.status_code,
            }
            try:
                entry["json"] = answer.json()
            except ValueError:
                entry["text"] = answer.text
            if "Link" in answer.headers:
                entry["link"] = answer.headers["Link"]
            entries.append(entry)
        # One answer a line: the file stays short, and still is one JSON document.
        lines = ",\n".join(json.dumps(entry, ensure_ascii=False) for entry in entries)
        host = json.dumps(self.answers.host)
        self.path.write_text(f'{{"host": {host}, "answers": [\n{lines}\n]}}\n')
        return len(new)


@dataclass(frozen=True)
class Outcome:
    """What one collection did."""

    requests: dict[str, int]
    """How many requests were sent, by path."""
    rows: dict[str, int]
    """How many rows were written, by table."""
    state: dict[str, Json]
    """The state that the collection left, by dlt resource."""
    lacking: list[str] = field(default_factory=list)
    """The rows that the case names and the tables do not hold as often as it says."""
    failed: str | None = None

    def differences(self, expect: dict[str, Json]) -> list[str]:
        """Return where the collection did something else than `expect` says.

        Of a collection that has to fail, the requests it sent until then are compared as well.
        """
        compared = ["requests", "rows", "state"]
        if "fails" in expect:
            if self.failed is None:
                return [f"did not fail, expected a failure with `{expect['fails']}`"]
            if str(expect["fails"]) not in self.failed:
                return [f"failed with `{self.failed}`, expected `{expect['fails']}`"]
            compared = ["requests"]
        elif self.failed is not None:
            return [f"failed: {self.failed}"]
        found = []
        for name in compared:
            if name not in expect:
                continue
            expected, actual = expect[name], getattr(self, name)
            if name == "requests":
                actual = together(actual, [path for path in expected if "*" in path])
            keys = sorted({*expected} | ({*actual} if name == "requests" else set()))
            found.extend(
                f"{name} of {key}: {show(actual.get(key))}, expected {show(expected.get(key))}"
                for key in keys
                if expected.get(key) != actual.get(key)
            )
        return [*found, *self.lacking]


def together(requests: dict[str, int], patterns: list[str]) -> dict[str, int]:
    """Return the requests by path, with the paths that fit a pattern counted as that pattern.

    `/files/*/comments` counts the requests for the comments of every file.
    """
    counted = dict(requests)
    for pattern in patterns:
        fitting = [path for path in counted if fnmatch.fnmatchcase(path, pattern)]
        if fitting:
            counted[pattern] = sum(counted.pop(path) for path in fitting)
    return counted


def cause_of(error: BaseException | None) -> str:
    """Return the innermost message of a failure that says something."""
    found = ""
    while error is not None:
        found = " ".join(str(error).split()) or found
        error = error.__cause__ or error.__context__
    return found[:200]


def show(value: Json) -> str:
    return "none" if value is None else json.dumps(value, ensure_ascii=False)


def without_hashes(state: Json) -> Json:
    """Return a state without the hashes that dlt keeps of the rows at a cursor's last value."""
    if isinstance(state, dict):
        return {key: without_hashes(held) for key, held in state.items() if key != "unique_hashes"}
    return state


def condition(column: str, value: Json) -> str:
    if value is None:
        return f'"{column}" is null'
    literal = str(value).replace("'", "''")
    return f"\"{column}\" = '{literal}'" if isinstance(value, str) else f'"{column}" = {value}'


@dataclass(frozen=True)
class Case:
    """One collection of a vendor and what it has to do."""

    name: str
    case: str
    """What the case shows, as a sentence."""
    clock: float
    """The time the collection runs at, in seconds since 1970."""
    expect: dict[str, Json]
    state: dict[str, Json] = field(default_factory=dict)
    """The state the collection starts with, by dlt resource. Without it, it is a first one."""
    select: tuple[str, ...] | None = None
    values: dict[str, str] = field(default_factory=dict)
    since: str | None = None
    """Where a first collection starts, as a timestamp. Without it, everything is collected."""
    answers: str = ANSWERS
    again: dict[str, Json] | None = None
    """A second collection into the tables that the first one wrote: its `expect`, its `clock`
    when it runs at another time, and its `state` when it does not start from the state that
    the first one left."""

    @classmethod
    def load(cls, path: Path) -> Case:
        held = yaml.safe_load(path.read_text(encoding="utf-8"))
        if "select" in held:
            held["select"] = tuple(held["select"])
        return cls(name=path.stem, **held)

    def collections(self) -> list[tuple[float, dict[str, Json], dict[str, Json] | None]]:
        """Return the time, what is expected and the state to start with of each collection.

        Without a state, a collection starts from the state that the one before it left.
        """
        first = [(self.clock, self.expect, self.state)]
        if self.again is None:
            return first
        clock = float(self.again.get("clock", self.clock))
        return [*first, (clock, self.again["expect"], self.again.get("state"))]

    def outcomes(self, source_path: Path, answers: Answers, secret: str | None) -> list[Outcome]:
        """Collect from the recorded answers, and return what each collection did.

        A second collection starts from the state that the first one left. With a secret, a
        request without a recorded answer is sent to the vendor, and its answer is shrunk as
        the vendor's `shrink.py` says. Nothing follows a collection that failed.
        """
        spec = yaml.safe_load(source_path.read_text(encoding="utf-8"))
        fetcher = importlib.import_module(f"kinds.{spec['x-api']}.fetcher")
        connection = Connection(
            secret=secret, values=self.values, since=self.since, select=self.select
        )
        stored = selection.plan(spec, self.select)
        names = [name for table in spec["resources"] if (name := table["name"]) in stored.tables]
        declared = {table["name"] for table in spec["resources"] if "columns" in table}
        shrink = shrinking(source_path.parent / "cases") if secret is not None else None
        groups = fetcher.groups(names)
        found: list[Outcome] = []
        with tempfile.TemporaryDirectory() as temporary:
            for clock, expect, start in self.collections():
                rows: dict[str, int] = {}
                state: dict[str, Json] = {}
                lacking: list[str] = []
                failed = None
                # A recorded answer is the same however long a collection waits for it. So a
                # request that dlt sends again is sent at once, unless the vendor is asked.
                waits = {"RUNTIME__REQUEST_BACKOFF_FACTOR": "0"} if secret is None else {}
                with (
                    mock.patch("time.time", return_value=float(clock)),
                    mock.patch.dict(os.environ, waits),
                    answers.during(keep=False, ask=secret is not None, shrink=shrink),
                ):
                    for group in groups:
                        pipeline = run.pipeline_in(Path(temporary), f"case_{group[0]}")
                        if start is not None:
                            with pipeline.managed_state() as held:
                                copied = json.loads(json.dumps(start))
                                held["sources"] = {spec["name"]: {"resources": copied}}
                        try:
                            source = fetcher.source(source_path, connection)
                            rows.update(run.collect(source, group, pipeline))
                        except Exception as error:  # ruff: ignore[blind-except]
                            failed = (
                                f"no recorded answer for {answers.asked[-1]}"
                                if answers.not_kept
                                else cause_of(error)
                            )
                            break
                        sources = pipeline.state.get("sources", {})
                        left = without_hashes(sources.get(spec["name"], {}).get("resources", {}))
                        # Tables that are collected by themselves each have a pipeline, and
                        # every pipeline holds the state the case starts with for all of them.
                        # A pipeline says where its own tables are, and not where the others are.
                        own = {
                            name
                            for name, resource in source.resources.items()
                            if len(groups) == 1 or resource.table_name in group
                        }
                        for name, held in left.items():
                            if len(groups) == 1 or name in own:
                                state[name] = held
                            else:
                                state.setdefault(name, held)
                    if failed is None:
                        rows_of = run.pipeline_in(Path(temporary), "case_rows")
                        with rows_of.sql_client() as sql:
                            lacking = self.lacking(sql.execute_sql, expect, declared)
                    sent = Counter(urlsplit(asked).path for asked in answers.asked)
                found.append(Outcome(dict(sent), rows, state, lacking, failed))
                if failed is not None:
                    break
        return found

    @staticmethod
    def lacking(
        execute: Callable[..., Any], expect: dict[str, Json], declared: set[str]
    ) -> list[str]:
        """Return the rows under `holds` that their table does not hold exactly once.

        And the rows under `lacks` that their table does hold. A row that cannot be looked up is
        returned as well: its table is none of `declared`, or a column or a value does not fit.
        """
        found = []
        for name, times in (("holds", 1), ("lacks", 0)):
            for table, rows in expect.get(name, {}).items():
                if table not in declared:
                    found.append(f"{name} names {table}, which is no table of the source file")
                    continue
                for row in rows:
                    where = " and ".join(starmap(condition, row.items()))
                    try:
                        statement = f"select count(*) from {run.DATASET}.{table} where {where}"
                        held = execute(statement)[0][0]
                    except DatabaseUndefinedRelation:
                        # A table without rows is not created.
                        held = 0
                    except DatabaseException as error:
                        found.append(f"{table} cannot be asked for {show(row)}: {cause_of(error)}")
                        continue
                    if held != times:
                        found.append(
                            f"{table} holds {held} rows with {show(row)}, expected {times}"
                        )
        return found


def issues_of(name: str, only: str | None, secret: str | None) -> int | None:
    """Run the cases of a vendor and return how many did something else than they expect.

    None is returned for a vendor without cases.
    """
    folder = folder_of(name) / "cases"
    cases = [Case.load(path) for path in sorted(folder.glob("*.yaml"))]
    cases = [case for case in cases if only in {None, case.name}]
    if not cases:
        return None
    source_path = source_file.source_path(folder_of(name), None)
    client = yaml.safe_load(source_path.read_text())["client"]
    if secret is not None and client["auth"].get("location") in {"query", "param"}:
        sys.exit(f"{name} takes its key in the address of a request, which a recording would keep")
    host = urlsplit(client.get("base_url") or client["url"]).netloc
    recorded: dict[str, Recorded] = {}
    issues = 0
    for case in cases:
        held = recorded.setdefault(case.answers, Recorded.load(folder / case.answers, host))
        outcomes = case.outcomes(source_path, held.answers, secret)
        found = [
            ("again: " if number else "") + difference
            for number, (outcome, (_, expect, _)) in enumerate(
                zip(outcomes, case.collections(), strict=False)
            )
            for difference in outcome.differences(expect)
        ]
        issues += bool(found)
        print(f"{name}/{case.name}: {'as expected' if not found else 'DIFFERS'}", flush=True)
        for difference in found:
            print(f"  {difference}")
    if secret is not None:
        for held in recorded.values():
            print(f"{name}/{held.path.name}: {held.save()} answers recorded")
    return issues


def main(arguments: argparse.Namespace) -> None:
    secret = None
    if arguments.record:
        if not arguments.vendor or not arguments.secret_from:
            sys.exit("--record needs the name of a vendor and --secret-from")
        secret = os.environ.get(arguments.secret_from)
        if not secret:
            sys.exit(f"set {arguments.secret_from} to the tenant's key or token")
    names = [arguments.vendor] if arguments.vendor else vendor_names()
    found = [issues_of(name, arguments.case, secret) for name in names]
    if all(issues is None for issues in found):
        sys.exit("no case was run")
    ran = [issues for issues in found if issues is not None]
    print(f"{len(ran)} vendors with cases, {sum(ran)} cases that differ")
    if any(ran):
        raise SystemExit(1)
