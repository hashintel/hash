"""Exercise the integrations profile using a disposable Graph and local Bronze fixture."""

import os
import shutil
from pathlib import Path
from uuid import uuid4

import live


def test_dbt_compose(tmp_path: Path) -> None:
    import pytest  # ruff: ignore[import-outside-top-level] - optional test dependency

    if not (template := os.environ.get("MIGRATED_DEV_GRAPH")):
        pytest.skip("Requires an idle migrated local Graph template")
    fixture = live.DBT / "examples/directory"
    project = tmp_path / "project"
    shutil.copytree(
        fixture,
        project,
        ignore=shutil.ignore_patterns("dbt_packages", "dbt_internal_packages", "logs", "target"),
    )
    name = f"dbt-test-{uuid4().hex}"
    with live.environment(template, tmp_path, shared=False, web_shortname="example-org") as (
        env,
        _,
    ):
        settings = dict(
            env,
            HASH_GRAPH_SERVICE_SECRET=env["HASH_SERVICE_SECRET"],
            HASH_DBT_PROJECT=str(project),
            HASH_INSTANCE="directory",
            DBT_POLL_SECONDS="2",
        )

        def compose(*args: str) -> str:
            return live.run(
                "docker",
                "compose",
                "-p",
                name,
                "-f",
                str(live.HERE.parents[2] / "infra/compose/compose.yml"),
                "-f",
                str(live.HERE / "tests/compose.dbt.yaml"),
                "--profile",
                "integrations",
                *args,
                env=settings,
            )

        def lake(sql: str) -> str:
            return compose(
                "exec",
                "-T",
                "integrations-dbt",
                "duckdb",
                "-no-agent",
                "-bail",
                "-noheader",
                "-list",
                "-cmd",
                ".read /hash/apps/hash-integrations/minio.sql",
                "-c",
                "ATTACH 'ducklake:postgres:' AS lake; USE lake; " + sql,
            ).removeprefix("true\n")

        def delivered(count: int) -> bool:
            exists = lake("""
                SELECT count(*) FROM information_schema.tables
                WHERE table_schema='delivery' AND table_name='checkpoint'
            """)
            if exists != "1":
                return False
            # Import advances the checkpoint while the old delivered edition can still coexist
            # with a pending update. Wait for both delivery tables to drain.
            progress = lake("""
                SELECT count(*), max(version) = (SELECT generation FROM delivery.checkpoint),
                       (SELECT count(*) = 3 AND bool_and(status='delivered') FROM delivery.entities),
                       (SELECT count(*) = 2 AND bool_and(status='delivered') FROM delivery.links)
                FROM hash_projection.publications
            """)
            return progress == f"{count}|true|true|true"

        def has_catalog(database: str) -> bool:
            return (
                compose(
                    "exec",
                    "-T",
                    "postgres",
                    "psql",
                    "-X",
                    "-U",
                    "postgres",
                    "-d",
                    database,
                    "-Atc",
                    "SELECT to_regclass('public.ducklake_snapshot') IS NOT NULL",
                )
                == "t"
            )

        def exercise() -> None:
            compose("up", "--no-build", "-d", "integrations-dbt")
            assert has_catalog("integrations_ducklake")
            assert not has_catalog("graph")
            lake((fixture / "fixtures/bronze.sql").read_text(encoding="utf-8"))
            compose("up", "--no-build", "-d", "--wait", "--wait-timeout", "60", "integrations-sink")
            live.wait_for(lambda: delivered(1), seconds=60)
            person = lake("SELECT entity_uuid FROM gold.entities WHERE source_id='1'")
            assert live.query_graph(env, person)[0]["properties"][live.NAME] == "Alice"
            lake("UPDATE bronze.people SET name='Alicia' WHERE id=1")
            live.wait_for(lambda: delivered(2), seconds=60)
            updated = live.query_graph(env, person)[0]
            assert updated["properties"][live.NAME] == "Alicia"
            compose("restart", "integrations-dbt", "integrations-sink")
            compose("up", "--no-build", "-d", "--wait", "--no-deps", "integrations-dbt")
            assert delivered(2)
            with (project / "models/people.sql").open("a", encoding="utf-8") as model:
                model.write("\n-- rebuild after a project edit\n")
            live.wait_for(lambda: delivered(3), seconds=60)
            assert (
                live.query_graph(env, person)[0]["metadata"]["recordId"]
                == updated["metadata"]["recordId"]
            )

        try:
            exercise()
        finally:
            compose("down", "--volumes", "--timeout", "3")
