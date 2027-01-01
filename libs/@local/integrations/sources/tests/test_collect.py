"""The collect stage: a second run, in a new folder that holds only the cursors of the first."""

import json
import os
import shutil
import sys
from pathlib import Path
from unittest import mock
from urllib.parse import urlsplit

import duckdb
import pytest
import sources
import yaml
from common import cases, collect, source_file
from common.compare import Answers
from common.connection import Connection
from common.vendor import folder_of, vendor_names
from kinds.graphql import fetcher

CASES = [
    path
    for name in vendor_names()
    for path in sorted((folder_of(name) / "cases").glob("*.yaml"))
    if (again := cases.Case.load(path).again) and "state" not in again
]


def recorded(path: Path, case: cases.Case) -> Answers:
    client = yaml.safe_load(source_file.source_path(path.parents[1]).read_text())["client"]
    host = urlsplit(client.get("base_url") or client["url"]).netloc
    return cases.Recorded.load(path.parent / case.answers, host).answers


def rows_in(folder: Path, table: str) -> int:
    files = [str(file) for file in (folder / "collect" / table).glob("*.parquet")]
    return duckdb.read_parquet(files).shape[0] if files else 0


@pytest.mark.parametrize("path", CASES, ids=lambda path: f"{path.parents[1].name}/{path.stem}")
def test_second_run_writes_only_what_is_new(path: Path, tmp_path: Path) -> None:
    case = cases.Case.load(path)
    answers = recorded(path, case)
    connection = Connection(values=case.values, since=case.since, select=case.select)

    first, second = tmp_path / "first", tmp_path / "second"
    for folder, (clock, expect, _) in zip((first, second), case.collections(), strict=True):
        with (
            mock.patch("time.time", return_value=clock),
            answers.during(keep=False, ask=False, shrink=None),
        ):
            collect.collect(source_file.source_path(path.parents[1]), connection, folder)
        assert {table: rows_in(folder, table) for table in expect["rows"]} == expect["rows"]
        # An old state file that stays would be carried from run to run.
        state = "collect/_dlt_pipeline_state"
        assert len(list((folder / state).iterdir())) == 1
        if folder == first:
            shutil.copytree(first / state, second / state)
            shutil.copy(first / "collect/init", second / "collect")


def run_stage(folder: Path, select: str, field: str, value: object) -> None:
    """Run the stage as Rust starts it, for Linear, with `value` in `field` of every row."""
    run = {"integration": {"vendor": "linear"}, "source_version": 1}
    (folder / "run.json").write_text(json.dumps({"input": run}))
    variables = {
        "HASH_STAGE_FOLDER": str(folder),
        "HASH_STAGE_RUN_FILE": str(folder / "run.json"),
        "HASH_STAGE_REASON_FILE": str(folder / "reason"),
        "KEY": "secret",
    }
    case = folder_of("linear") / "cases/row-at-the-cursor.yaml"
    value_at = fetcher.value_at
    with (
        mock.patch.dict(os.environ, variables),
        mock.patch.object(sys, "argv", f"_ collect --secret-from KEY --select {select}".split()),
        mock.patch.object(
            fetcher, "value_at", lambda *at: value if at[1] == [field] else value_at(*at)
        ),
        recorded(case, cases.Case.load(case)).during(keep=False, ask=False, shrink=None),
    ):
        sources.main()


@pytest.mark.parametrize(
    ("select", "field", "value", "reason"),
    [
        ("nothing", "", None, "invalid selection: `nothing` is not in linear v1"),
        ("customers", "name", None, "table `customers` column `name` which is not nullable"),
        ("customers", "updatedAt", None, "`updated_at` has the value `None`"),
        ("customers", "createdAt", "text", "a value of customers.created_at does not fit"),
    ],
)
def test_failed_for_good(
    tmp_path: Path, select: str, field: str, value: object, reason: str
) -> None:
    with pytest.raises(SystemExit) as stopped:
        run_stage(tmp_path, select, field, value)
    assert stopped.value.code == collect.FAILED_FOR_GOOD
    assert reason in (tmp_path / "reason").read_text()


def test_object_in_a_text_column_is_kept(tmp_path: Path) -> None:
    run_stage(tmp_path, "customers", "logoUrl", {"a": "b"})
    rows = duckdb.read_parquet(f"{tmp_path}/collect/customers/*.parquet")
    assert {json.loads(text)["a"] for (text,) in rows.project("logo_url").fetchall()} == {"b"}
