#!/usr/bin/env python3
"""Restore and run the late shipment demo backend with Docker Compose and Python 3.10+."""

import argparse
import gzip
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
manifest = json.loads((root / "manifest.json").read_text())
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("command", choices=["up", "verify", "stop", "reset"])
parser.add_argument("--project", default="hash-late-shipment-demo")
parser.add_argument("--confirm-reset", action="store_true")
args = parser.parse_args()
if not args.project.startswith("hash-late-shipment-demo"):
    parser.error("The project name must start with hash-late-shipment-demo.")

# Only Docker connection settings are inherited, so local HASH credentials never reach the demo.
env = {
    key: value
    for key, value in os.environ.items()
    if key in ("PATH", "HOME") or key.startswith("DOCKER_")
}
compose = ["docker", "compose", "--project-name", args.project, "--env-file", os.devnull, "-f", str(root / "compose.json")]
if os.environ.get("HASH_DEMO_TEST_OVERRIDE"):
    compose += ["-f", os.environ["HASH_DEMO_TEST_OVERRIDE"]]

ENTITIES = """SELECT ee.properties FROM entity_temporal_metadata tm
  JOIN entity_editions ee USING (entity_edition_id)
  JOIN entity_is_of_type et USING (entity_edition_id)
  JOIN ontology_ids o ON o.ontology_id = et.entity_type_ontology_id
  WHERE upper_inf(tm.transaction_time) AND upper_inf(tm.decision_time) AND NOT ee.archived
  AND o.base_url = 'https://hash.ai/@h/types/entity-type/{}/'"""
H = "http://localhost:3300/@h/types/property-type/"
ALICE = "http://localhost:3300/@alice/types/property-type/"


def dc(*command, stdin=None, capture=False):
    return subprocess.run(
        [*compose, *command],
        input=stdin,
        stdout=subprocess.PIPE if capture else None,
        check=True,
        env=env,
        cwd=root,
    ).stdout


def sql(database, statement):
    return (
        dc("exec", "-T", "postgres", "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database, stdin=statement.encode(), capture=True)
        .decode()
        .strip()
    )


def verify():
    orders = ENTITIES.format("sales-order")
    row = sql(
        "graph",
        f"""SELECT count(*) FILTER (WHERE properties->>'{ALICE}waiting-for-shipment/' = 'S-184'),
        sum((properties->>'{ALICE}units-at-risk/')::numeric)::bigint,
        sum((properties->>'{H}units-ordered/')::numeric)::bigint FROM ({orders}) o""",
    )
    found = dict(zip(("orders_at_risk", "units_at_risk", "units_ordered"), map(int, row.split("|"))))
    for name, value in found.items():
        if value != manifest["expected"][name]:
            raise RuntimeError(f"{name}: expected {manifest['expected'][name]}, found {value}")
    print("Data check passed:", json.dumps(found), flush=True)


def up():
    for name, entry in manifest["files"].items():
        if hashlib.sha256((root / "data" / name).read_bytes()).hexdigest() != entry["sha256"]:
            raise RuntimeError(f"Checksum mismatch: data/{name}. Restore the file from Git.")
    dc("up", "-d", "--build", "--wait", "--wait-timeout", "180", "postgres")
    fingerprint = hashlib.sha256((root / "manifest.json").read_bytes()).hexdigest()
    if sql("postgres", "SELECT to_regclass('public.demo_restore') IS NOT NULL") == "t":
        if sql("postgres", "SELECT fingerprint FROM demo_restore") != fingerprint:
            raise RuntimeError("This project holds another snapshot. Run reset --confirm-reset, then up.")
        print("Existing demo data kept.", flush=True)
    else:
        for database in ("graph", "kratos"):
            if sql(database, "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") != "0":
                raise RuntimeError("Restore refused: the database is not empty. Run reset --confirm-reset, then up.")
        for database in ("graph", "kratos"):
            print(f"Restoring {database}...", flush=True)
            for section in ("pre-data", "data", "post-data"):
                script = gzip.decompress((root / "data" / f"{database}-{section}.sql.gz").read_bytes())
                dc("exec", "-T", "postgres", "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database, "-o", "/dev/null", stdin=script)
            sql(
                database,
                f"GRANT USAGE ON SCHEMA public TO {database}; GRANT ALL ON ALL TABLES IN SCHEMA public TO {database}; GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO {database}; ANALYZE;",
            )
        sql("postgres", f"CREATE TABLE demo_restore (fingerprint text); INSERT INTO demo_restore VALUES ('{fingerprint}');")
    dc("up", "-d", "--build", "--wait", "--wait-timeout", "240")
    verify()
    print("\nBackend ready on http://localhost:5301. Start the frontend next (see README.md).", flush=True)


try:
    if args.command == "up":
        up()
    elif args.command == "verify":
        verify()
    elif args.command == "stop":
        dc("down")
        print("Stopped. The data is kept.")
    elif not args.confirm_reset:
        parser.error("Reset deletes this demo's local data. Pass --confirm-reset to proceed.")
    else:
        dc("down", "--volumes")
except (subprocess.CalledProcessError, RuntimeError, OSError) as error:
    sys.exit(str(error))
