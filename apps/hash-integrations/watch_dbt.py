"""Poll the configured Bronze schema and mounted dbt project in development Compose."""
# ruff: file-ignore[implicit-namespace-package] - standalone Compose entrypoint

import hashlib
import json
import logging
import os
import subprocess  # ruff: ignore[suspicious-subprocess-import] - fixed local executables
import time
from pathlib import Path

HERE = Path(__file__).parent
PROJECT = Path("/project")
CHECKPOINT = Path("/state/input")
READY = Path("/hash/published")
LOGGER = logging.getLogger(__name__)


def inputs() -> str | None:
    # Filter by active Bronze table IDs so Gold and delivery commits cannot trigger a run.
    sql = """
        ATTACH 'ducklake:postgres:' AS lake (READ_ONLY);
        WITH bronze AS (
            SELECT t.table_uuid, t.table_id, t.begin_snapshot
            FROM __ducklake_metadata_lake.main.ducklake_table AS t
            JOIN __ducklake_metadata_lake.main.ducklake_schema AS s USING (schema_id)
            WHERE t.end_snapshot IS NULL AND s.end_snapshot IS NULL
              AND s.schema_name = getenv('HASH_DBT_BRONZE_SCHEMA')
        ), changed AS (
            SELECT snapshot_id, unnest(flatten(map_values(changes))) AS changed_id
            FROM ducklake_snapshots('lake')
        )
        SELECT table_uuid, greatest(begin_snapshot, max(snapshot_id))
        FROM bronze LEFT JOIN changed ON changed_id = table_id::VARCHAR
        GROUP BY table_uuid, begin_snapshot ORDER BY table_uuid;
    """
    result = subprocess.run(
        ["/usr/local/bin/duckdb", "-no-agent", "-no-init", "-bail", "-noheader", "-list"],
        input=(HERE / "minio.sql").read_text(encoding="utf-8") + sql,
        text=True,
        stdout=subprocess.PIPE,
        check=True,
    )
    versions = result.stdout.removeprefix("true\n").strip()
    if not versions:
        return None
    digest = hashlib.sha256(versions.encode())
    for root in (PROJECT, Path(os.environ["DBT_PACKAGES_INSTALL_PATH"])):
        for path in sorted(root.rglob("*")):
            if path.suffix in {".sql", ".yaml", ".yml", ".json"} and path.is_file():
                digest.update(str(path).encode())
                digest.update(hashlib.sha256(path.read_bytes()).digest())
    return digest.hexdigest()


def poll() -> None:
    revision = inputs()
    if revision is None:
        READY.unlink(missing_ok=True)
        LOGGER.info("Waiting for Bronze tables")
        return
    if not CHECKPOINT.exists() or CHECKPOINT.read_text(encoding="utf-8") != revision:
        results = Path(os.environ["DBT_TARGET_PATH"], "run_results.json")
        results.unlink(missing_ok=True)
        subprocess.run(["/usr/local/bin/dbt", "run"], check=True)
        if not any(
            row["unique_id"] == "model.hash_projection.publications" and row["status"] == "success"
            for row in json.loads(results.read_text(encoding="utf-8"))["results"]
        ):
            raise RuntimeError("Enable the hash_projection models in dbt_project.yml")
        temporary = CHECKPOINT.with_suffix(".tmp")
        temporary.write_text(revision, encoding="utf-8")
        temporary.replace(CHECKPOINT)
        LOGGER.info("Published Gold snapshot")
    READY.touch()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    period = int(os.environ["DBT_POLL_SECONDS"])
    if period < 1:
        raise ValueError("DBT_POLL_SECONDS must be positive")
    READY.unlink(missing_ok=True)
    while True:
        start = time.monotonic()
        try:
            poll()
        except Exception:
            LOGGER.exception("dbt poll failed, retaining the previous checkpoint")
            READY.unlink(missing_ok=True)
        time.sleep(max(0, period - (time.monotonic() - start)))
