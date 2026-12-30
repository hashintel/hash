"""Run from the repo root. Only the fresh clone receives Graph requests."""

# Standalone test CLI using local project binaries and Docker from PATH.
# ruff: file-ignore[print, suspicious-subprocess-import, start-process-with-partial-path]

import argparse
import contextlib
import datetime as dt
import http.client
import http.server
import json
import os
import re
import secrets
import shutil
import signal
import socket
import subprocess as sp
import tempfile
import time
import urllib.request
import uuid
from collections.abc import Callable, Generator
from pathlib import Path
from typing import TypedDict

# Test data never includes customer input. Commands are argument vectors, not shell scripts.
type JsonObject = dict[str, object]


class GraphMetadata(TypedDict):
    archived: bool
    recordId: dict[str, str]
    provenance: dict[str, JsonObject]
    temporalVersioning: dict[str, dict[str, dict[str, str]]]


class GraphRecord(TypedDict):
    metadata: GraphMetadata
    properties: JsonObject
    linkData: dict[str, str]


class DrainSummary(TypedDict, total=False):
    checkpoint: int
    frontier: int
    imported: int
    confirmed: int
    waves: int
    queue: dict[str, int]
    outcomes: dict[str, int]


type Row = tuple[str, int, str, str | None, int | None, int | None, str | None]
HERE = Path(__file__).resolve().parents[1]
POSTGRES = os.environ.get("SINK_TEST_POSTGRES", "hash-postgres-1")
DBT = HERE.parents[2] / "libs/@local/integrations/dbt"
MINIO = "ghcr.io/hashdeps/minio:RELEASE.2025-09-07T16-13-09Z"
NAME = "https://blockprotocol.org/@blockprotocol/types/property-type/name/"
FIRST = "2025-01-01T10:00:00.123456Z"
SECOND = "2025-01-02T10:00:00.123457Z"
THIRD = "2025-01-03T10:00:00.123458Z"


def run(*args: str, env: dict[str, str] | None = None, stdin: str | None = None) -> str:
    return sp.check_output(args, text=True, timeout=120, env=env, input=stdin).strip()


def psql(query: str, database: str = "postgres", **variables: str) -> str:
    return run(
        "docker",
        "exec",
        "-i",
        POSTGRES,
        "psql",
        "-XAt",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        database,
        *(f"--set={name}={value}" for name, value in variables.items()),
        stdin=query,
    )


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def wait_for(check: Callable[[], object], seconds: int = 30) -> None:
    deadline = time.monotonic() + seconds
    while not check():
        if time.monotonic() >= deadline:
            raise TimeoutError("condition not reached")
        time.sleep(0.05)


def stop(child: sp.Popen[str] | sp.Popen[bytes]) -> None:
    if child.poll() is None:
        child.terminate()
        try:
            child.wait(10)
        except sp.TimeoutExpired:
            child.kill()
            child.wait()


@contextlib.contextmanager
def environment(  # ruff: ignore[too-many-locals]
    template: str, folder: Path, *, shared: bool, web_shortname: str = "example-org"
) -> Generator[tuple[dict[str, str], str]]:
    assert re.fullmatch(r"[a-z][a-z0-9_]{0,62}", template)
    token = secrets.token_hex(6)
    database = f"sink_graph_{token}"
    port = str(free_port())
    password = run("docker", "exec", POSTGRES, "printenv", "POSTGRES_PASSWORD")
    pg_port = run("docker", "port", POSTGRES, "5432/tcp").splitlines()[0].rsplit(":", 1)[1]
    secret = secrets.token_hex(32)
    base = {
        key: value
        for key, value in os.environ.items()
        if key != "RUST_LOG" and not key.startswith(("HASH_", "PG", "DBT_ENV_SECRET_", "AWS_"))
    }
    with contextlib.ExitStack() as stack:
        psql(f'CREATE DATABASE {database} TEMPLATE "{template}"')
        stack.callback(psql, f"DROP DATABASE {database} WITH (FORCE)")
        web, actor = psql(
            "SELECT w.id, m.id FROM web w JOIN machine_actor m ON m.identifier = 'system-' || w.id WHERE w.shortname = :'web_shortname'",
            database,
            web_shortname=web_shortname,
        ).split("|")
        graph = dict(
            base,
            HASH_GRAPH_SERVICE_SECRET=secret,
            HASH_GRAPH_PG_HOST="127.0.0.1",
            HASH_GRAPH_PG_PORT=pg_port,
            HASH_GRAPH_PG_USER="postgres",
            HASH_GRAPH_PG_PASSWORD=password,
            HASH_GRAPH_RPC_ENABLED="false",
            HASH_GRAPH_EMBED_ADMIN="false",
            HASH_GRAPH_EMBED_TYPE_FETCHER="true",
            HASH_GRAPH_TYPE_FETCHER_PORT=str(free_port()),
        )
        log = stack.enter_context((folder / "graph.log").open("w"))
        server = sp.Popen(
            [
                "target/debug/hash-graph",
                "server",
                "--database",
                database,
                "--api-host",
                "127.0.0.1",
                "--api-port",
                port,
                "--skip-embedding-creation",
            ],
            env=graph,
            stdout=log,
            stderr=log,
        )
        stack.callback(stop, server)

        def online() -> bool:
            if server.poll() is not None:
                raise RuntimeError((folder / "graph.log").read_text()[-1600:])
            with socket.socket() as sock:
                return sock.connect_ex(("127.0.0.1", int(port))) == 0

        wait_for(online)
        env = dict(
            base,
            HASH_GRAPH_HTTP_PORT=port,
            HASH_GRAPH_LOG_LEVEL="warn,hash_integrations=debug",
            HASH_ACTOR_ID=actor,
            HASH_WEB_ID=web,
            HASH_SERVICE_SECRET=secret,
        )
        if shared:
            name = f"sink_lake_{token}"
            psql(f"CREATE DATABASE {name}")
            stack.callback(psql, f"DROP DATABASE {name} WITH (FORCE)")
            account, key = "sinktest", secrets.token_hex(20)
            container = run(
                "docker",
                "run",
                "--rm",
                "-d",
                "-p",
                "127.0.0.1::9000",
                "-e",
                "MINIO_ROOT_USER",
                "-e",
                "MINIO_ROOT_PASSWORD",
                MINIO,
                "server",
                "/data",
                env=dict(base, MINIO_ROOT_USER=account, MINIO_ROOT_PASSWORD=key),
            )
            stack.callback(run, "docker", "rm", "-f", container)
            endpoint = run("docker", "port", container, "9000/tcp")
            wait_for(
                lambda: (
                    sp.run(
                        [
                            "docker",
                            "exec",
                            container,
                            "sh",
                            "-ec",
                            'mc alias set local http://127.0.0.1:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" && mc mb --ignore-existing local/hash-integrations',
                        ],
                        capture_output=True,
                        check=False,
                        timeout=10,
                    ).returncode
                    == 0
                )
            )
            env.update(
                PGHOST="127.0.0.1",
                PGPORT=pg_port,
                PGUSER="postgres",
                PGPASSWORD=password,
                PGDATABASE=name,
                PGSSLMODE="disable",
                HASH_S3_ENDPOINT=endpoint,
                HASH_S3_BUCKET="hash-integrations",
                HASH_S3_USE_SSL="false",
                AWS_REGION="us-east-1",
                DBT_ENV_SECRET_S3_KEY=account,
                DBT_ENV_SECRET_S3_SECRET=key,
            )
        yield env, database


def graph_request(env: dict[str, str], path: str, body: JsonObject) -> JsonObject:
    request = urllib.request.Request(
        f"http://127.0.0.1:{env['HASH_GRAPH_HTTP_PORT']}/{path}",
        json.dumps(body).encode(),
        {
            "Content-Type": "application/json",
            "Authorization": "HASH-Service " + env["HASH_SERVICE_SECRET"],
            "X-Authenticated-User-Actor-Id": env["HASH_ACTOR_ID"],
        },
    )
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(
        request, timeout=20
    ) as response:
        return json.load(response)


def query_graph(env: dict[str, str], entity_uuid: str, at: str | None = None) -> list[GraphRecord]:
    axes = {
        "pinned": {"axis": "decisionTime" if at else "transactionTime", "timestamp": at},
        "variable": {
            "axis": "transactionTime" if at else "decisionTime",
            "interval": {"start": None, "end": None},
        },
    }
    filters = [
        {"equal": [{"path": [path]}, {"parameter": value}]}
        for path, value in [("webId", env["HASH_WEB_ID"]), ("uuid", entity_uuid)]
    ]
    entities = graph_request(
        env,
        "entities/query",
        {
            "filter": {"all": filters},
            "temporalAxes": axes,
            "includeDrafts": False,
            "includePermissions": False,
            "limit": 2,
        },
    )["entities"]
    assert isinstance(entities, list)
    return entities


def clock(record: GraphRecord, axis: str = "decisionTime") -> str:
    value = record["metadata"]["temporalVersioning"][axis]["start"]["limit"]
    return (
        dt.datetime
        .fromisoformat(value)
        .astimezone(dt.UTC)
        .isoformat(timespec="microseconds")
        .replace("+00:00", "Z")
    )


def literal(value: object) -> str:
    return "NULL" if value is None else "'" + str(value).replace("'", "''") + "'"


def person(key: int, label: str = "Alice", at: str | None = FIRST) -> Row:
    return ("upsert_entity", key, "person", label, None, None, at)


def link(key: int, left: int, right: int) -> Row:
    return (
        "upsert_link",
        key,
        "affiliated-with",
        None,
        left,
        right,
        FIRST,
    )


class Suite:
    def __init__(self, folder: Path, env: dict[str, str], database: str) -> None:
        self.folder, self.env, self.database = folder, env, database
        self.instance = f"fixture-{secrets.token_hex(6)}"
        shared = "PGDATABASE" in env
        catalog = "postgres:" if shared else str(folder / "graph.ducklake")
        self.command = [
            "target/debug/hash-integrations",
            "sink",
            "--dbt-snapshots",
            "--instance",
            self.instance,
            "--catalog",
            catalog,
            "--poll-ms",
            "250",
        ]
        self.prefix = (HERE.parent / "minio.sql").read_text() if shared else ""
        self.prefix += f"ATTACH 'ducklake:{catalog}' AS lake"
        if shared:
            self.prefix += f" (DATA_PATH 's3://hash-integrations/{self.instance}/')"
        self.prefix += f"; USE lake; SET VARIABLE instance='{self.instance}';"
        self.sql("CALL lake.set_option('data_inlining_row_limit', 0);")

    def sql(self, text: str) -> str:
        output = run(
            "duckdb",
            "-no-init",
            "-no-agent",
            "-bail",
            "-noheader",
            "-list",
            stdin=self.prefix + "\n" + text,
            env=self.env,
        )
        # CREATE SECRET prints its own result before the actual SELECT.
        return output.removeprefix("true\n") if "PGDATABASE" in self.env else output

    def publish(self, *rows: Row) -> None:
        values = ",".join(
            f"({i}," + ",".join(map(literal, row)) + ")" for i, row in enumerate(rows, 1)
        )
        self.sql(
            "CREATE TEMP TABLE changes(ordinal BIGINT, action VARCHAR, id VARCHAR, kind VARCHAR, "  # ruff: ignore[hardcoded-sql-expression] - escaped local fixtures
            "label VARCHAR, src VARCHAR, dst VARCHAR, at_time VARCHAR);"
            f"INSERT INTO changes VALUES {values};\n"
            + (HERE / "tests/fixture.sql").read_text()
            + (HERE / "tests/projection.sql").read_text()
        )

    def drain(self, *args: str, fail: bool = False) -> tuple[DrainSummary, str]:
        result = sp.run(
            [*self.command, "--drain", *args],
            env=self.env,
            capture_output=True,
            text=True,
            check=False,
            timeout=120,
        )
        report = result.stdout + result.stderr
        assert (result.returncode != 0) == fail, report[-3000:]
        summary = next(
            (
                json.loads(line)
                for line in result.stdout.splitlines()
                if line.startswith("{") and '"frontier"' in line
            ),
            None,
        )
        if not summary and not fail:
            raise AssertionError(report[-2000:])
        return summary or {}, report

    def kill(self, point: str) -> None:
        # Hold the real Graph response outside the sink until the process has been killed.
        graph_port = int(self.env["HASH_GRAPH_HTTP_PORT"])
        killed = False

        def terminate() -> None:
            nonlocal killed
            _, output = self.drain(fail=True)
            assert "writer already running" in output, output
            child.kill()
            assert child.wait(10) == -signal.SIGKILL
            killed = True

        class Relay(http.server.BaseHTTPRequestHandler):
            def forward(self) -> None:
                assert self.path in {"/entities/query", "/entities/bulk"}
                body = self.rfile.read(int(self.headers["Content-Length"]))
                if point == "after_claim":
                    assert self.path == "/entities/query"
                    terminate()
                    return
                with contextlib.closing(
                    http.client.HTTPConnection("127.0.0.1", graph_port, timeout=20)
                ) as graph:
                    headers = {
                        k: v
                        for k, v in self.headers.items()
                        if k.lower() not in {"host", "accept-encoding"}
                    }
                    graph.request(self.command, self.path, body, headers)
                    response = graph.getresponse()
                    payload = response.read()
                    assert response.status == 200, response.status
                if point == "after_graph" and self.path == "/entities/bulk":
                    terminate()
                    return
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            # BaseHTTPRequestHandler dispatches on the exact HTTP method name.
            do_POST = forward  # ruff: ignore[mixed-case-variable-in-class-scope]
            do_PATCH = forward  # ruff: ignore[mixed-case-variable-in-class-scope]

        path = self.folder / "interrupted.log"
        with http.server.HTTPServer(("127.0.0.1", 0), Relay) as relay, path.open("w") as log:
            relay.timeout = 20
            child = sp.Popen(
                [*self.command, "--watch", "--port", str(relay.server_port)],
                stdout=log,
                stderr=log,
                env=self.env,
            )
            try:
                relay.handle_request()  # Read after claim.
                if point != "after_claim":
                    relay.handle_request()  # Bulk write.
                if point == "after_ack":
                    wait_for(lambda: "completed delivery wave" in path.read_text())
                    terminate()
                assert killed, path.read_text()[-2000:]
            finally:
                stop(child)

    def uid(self, key: int) -> str:
        return str(
            uuid.uuid5(
                uuid.UUID("d6e2c7a1-f84b-4e3a-9c0d-5b7f1e3a2d4c"),
                f"{self.instance}::fixture::{key}",
            )
        )

    def query(self, key: int, at: str | None = None) -> list[GraphRecord]:
        return query_graph(self.env, self.uid(key), at)

    def editions(self, key: int) -> int:
        return int(
            psql(
                "SELECT count(DISTINCT entity_edition_id) FROM entity_temporal_metadata WHERE entity_uuid=:'entity'",
                self.database,
                entity=self.uid(key),
            )
        )

    def _delayed_endpoint(self, team: Row, relationship: Row) -> None:
        # Simulate a delayed endpoint, including a restart with only the link outstanding.
        self.publish(person(1), relationship)
        self.sql("UPDATE hash_projection.publications SET instance='other'")
        assert "wrong source instance" in self.drain(fail=True)[1]
        assert not self.query(1)
        self.sql("UPDATE hash_projection.publications SET instance=getvariable('instance')")
        summary, log = self.drain(fail=True)
        assert summary, log
        assert summary["confirmed"] == 1, log
        assert summary["queue"]["outstanding"] == 1, log
        assert not self.query(3)
        assert self.sql("SELECT status FROM delivery.links") == "pending"
        version = int(self.sql("SELECT generation FROM delivery.checkpoint"))
        self.sql(f"CALL ducklake_expire_snapshots('lake', versions=>[{version}])")
        self.publish(person(1), team, relationship)
        summary, log = self.drain()
        assert summary["imported"] == 1, log
        assert summary["waves"] == 2, log
        assert self.editions(1) == self.editions(2) == self.editions(3) == 1
        assert clock(self.query(3)[0]) == FIRST
        assert self.sql("SELECT status FROM delivery.links") == "delivered"
        print("PASS cross-publication endpoints and unchanged rows", flush=True)

    def exercise(self) -> None:
        team: Row = ("upsert_entity", 2, "institution", "Team", None, None, FIRST)
        relationship = link(3, 1, 2)
        self._delayed_endpoint(team, relationship)
        self.publish(person(1, "Bob", SECOND), team, relationship)
        self.publish(person(1, "Alice", THIRD), team, relationship)
        # Simulate a subsequent build that has not passed tests.
        self.sql("CREATE OR REPLACE TABLE gold.entities AS SELECT 1 AS broken")
        summary, log = self.drain()
        assert summary["imported"] == 2, log
        assert summary["confirmed"] == 2, log
        assert self.editions(1) == 3
        assert self.query(1, FIRST)[0]["properties"][NAME] == "Alice"
        assert self.query(1, SECOND)[0]["properties"][NAME] == "Bob"
        assert clock(self.query(1)[0]) == THIRD
        assert self.sql("SELECT count(*) FROM delivery.entities WHERE properties IS NULL") == "2"
        assert "Graph request" not in self.drain()[1]
        print("PASS pinned Gold versions, ordered updates, decision time and replay", flush=True)

        self.publish(person(1, "Alice", THIRD), team, relationship, person(4))
        self.kill("after_claim")
        assert self.editions(4) == 0
        self.kill("after_graph")
        assert self.editions(4) == 1
        assert self.drain()[0]["confirmed"] == 1
        assert self.editions(4) == 1
        print("PASS interrupted Graph confirmation", flush=True)

        checkpoint = self.sql("SELECT generation FROM delivery.checkpoint")
        self.publish(person(1, "Alice", THIRD), person(4))
        assert "--archive-missing" in self.drain(fail=True)[1]
        assert self.sql("SELECT generation FROM delivery.checkpoint") == checkpoint
        summary, log = self.drain("--archive-missing")
        assert summary["waves"] == 2, log
        assert summary["confirmed"] == 2, log
        assert self.query(2)[0]["metadata"]["archived"]
        assert self.query(3)[0]["metadata"]["archived"]
        print("PASS explicit archive consent and link-before-endpoint ordering", flush=True)

        self._snapshot_retry()
        self.watch(person(1, "Alice", THIRD), person(4, "Updated", THIRD))
        self._check_manifest()

    def _snapshot_retry(self) -> None:
        alice = person(1, "Alice", THIRD)
        self.publish(alice, person(4, "Delayed", SECOND))
        self.drain("--max-attempts", "1", "--port", str(free_port()), fail=True)
        key = self.sql("SELECT operation_id FROM delivery.entities WHERE status='failed'")
        assert self.sql("SELECT count(*) FROM delivery.entities WHERE status='delivered'") == "3"
        self.publish(alice, person(4, "Updated", THIRD))
        summary, log = self.drain(fail=True)
        assert summary["queue"]["outstanding"] == 2, log
        assert summary["queue"]["failed"] == 1, log
        assert self.editions(4) == 1
        run(*self.command, "--requeue", key, env=self.env)
        assert self.drain()[0]["confirmed"] == 2
        assert self.editions(4) == 3
        assert clock(self.query(4)[0]) == THIRD
        print(
            "PASS failed updates preserve the previous confirmation and block successors",
            flush=True,
        )

    def _check_manifest(self) -> None:
        checkpoint = self.sql("SELECT generation FROM delivery.checkpoint")
        current = (person(1, "Alice", THIRD), person(4, "Updated", THIRD), person(25))
        self.publish(*current)
        self.sql(
            "UPDATE hash_projection.publications SET tables = {entities: uuid(), links: uuid()} "
            "WHERE version = (SELECT max(version) FROM hash_projection.publications)"
        )
        assert "corrupt dbt publication" in self.drain(fail=True)[1]
        assert self.sql("SELECT generation FROM delivery.checkpoint") == checkpoint
        print("PASS corrupt manifest rollback", flush=True)

    def watch(self, *existing: Row) -> None:
        with (self.folder / "watch.log").open("w") as log:
            child = sp.Popen(self.command, env=self.env, stdout=log, stderr=log)
            try:
                wait_for(
                    lambda: (
                        child.poll() is not None
                        or "recovered delivery state" in (self.folder / "watch.log").read_text()
                    )
                )
                time.sleep(0.15)
                self.publish(*existing, person(25))
                wait_for(lambda: child.poll() is not None or self.query(25))
                assert child.poll() is None, (self.folder / "watch.log").read_text()[-2000:]
                child.terminate()
                assert child.wait(20) == 0
                assert self.editions(25) == 1
            finally:
                stop(child)
        print("PASS watch observes concurrent publication and drains on SIGTERM", flush=True)


def exercise_directory(folder: Path, env: dict[str, str]) -> None:
    """Verify an initial load, one edit and an unchanged rerun with the directory project."""
    project = folder / "project"
    example = DBT / "examples/directory"
    for subdir in ("models", "macros"):
        shutil.copytree(example / subdir, project / subdir)
    instance = f"directory-{secrets.token_hex(6)}"
    (project / "dbt_project.yml").write_text(
        (example / "dbt_project.yml").read_text() + f"\nvars: {{hash_instance: {instance}}}\n"
    )
    catalog = str(folder / "graph.ducklake")
    shared = "PGDATABASE" in env
    prefix = ""
    if shared:
        catalog = "postgres:"
        prefix = (HERE.parent / "minio.sql").read_text()
    prefix += f"ATTACH 'ducklake:{catalog}' AS lake"
    if shared:
        prefix += f" (DATA_PATH 's3://hash-integrations/{instance}/')"
    prefix += "; USE lake;"

    def sql(statement: str) -> str:
        return run(
            "duckdb",
            "-no-init",
            "-no-agent",
            "-bail",
            "-noheader",
            "-list",
            env=env,
            stdin=prefix + statement,
        ).removeprefix("true\n")

    dbt_env = {
        key: value
        for key, value in env.items()
        if key not in {"HASH_SERVICE_SECRET", "HASH_WEB_ID", "HASH_ACTOR_ID"}
    }
    dbt_env.update(
        DBT_PROFILES_DIR=str(DBT),
        DBT_PACKAGES_INSTALL_PATH=str(DBT / "graph/packages"),
        DBT_TARGET_PATH=str(folder / "target"),
        DBT_LOG_PATH=str(folder / "logs"),
        DBT_SEND_ANONYMOUS_USAGE_STATS="false",
        DBT_DISABLE_VERSION_CHECK="true",
        HASH_DBT_CATALOG=catalog,
        HASH_DBT_ONTOLOGY=str(example / "ontology.json"),
    )

    sql(
        "CALL lake.set_option('data_inlining_row_limit', 0);"
        + (example / "fixtures/bronze.sql").read_text()
    )
    for expected in [5, 1, 0]:
        if expected == 1:
            sql("UPDATE bronze.people SET name='Alicia' WHERE id=1;")
        run(
            "dbt",
            "run",
            "--project-dir",
            str(project),
            "--target",
            "shared_s3" if shared else "local",
            env=dbt_env,
        )
        output = run(
            "target/debug/hash-integrations",
            "sink",
            "--dbt-snapshots",
            "--drain",
            "--instance",
            instance,
            "--catalog",
            catalog,
            env=env,
        )
        summary = next(
            json.loads(line)
            for line in output.splitlines()
            if line.startswith("{") and '"frontier"' in line
        )
        assert summary["imported"] == expected, summary
        assert summary["confirmed"] == expected, summary
        person_id = sql("SELECT entity_uuid FROM gold.entities WHERE source_id='1'")
        expected_name = "Alice" if expected == 5 else "Alicia"
        assert query_graph(env, person_id)[0]["properties"][NAME] == expected_name
    print("PASS directory dbt build, incremental edit and unchanged publication", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--template", required=True, help="Idle, migrated development Graph database"
    )
    parser.add_argument("--web", default="example-org")
    parser.add_argument("--storage", choices=("file", "shared", "both"), default="both")
    parser.add_argument(
        "--dbt-directory",
        action="store_true",
        help="Run dbt against the directory fixture instead of mock Gold snapshots",
    )
    options = parser.parse_args()
    for backend in ("file", "shared"):
        if options.storage not in {backend, "both"}:
            continue
        print("Testing", backend, flush=True)
        with (
            tempfile.TemporaryDirectory() as temp,
            environment(
                options.template, Path(temp), shared=backend == "shared", web_shortname=options.web
            ) as (settings, db),
        ):
            if options.dbt_directory:
                exercise_directory(Path(temp), settings)
            else:
                Suite(Path(temp), settings, db).exercise()
