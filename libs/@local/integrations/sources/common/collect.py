"""Collects a vendor as a stage of a run: what changed since the last run, into a local folder.

`libs/@local/integrations/run` starts it, keeps the folder in the bucket, and says in its README
what a stage is given and what its exit code means.
"""

import argparse
import importlib
import json
import os
import sys
import tempfile
from pathlib import Path

import dlt
import yaml
from dlt.common.schema.exceptions import CannotCoerceNullException, DataValidationError
from dlt.extract.incremental.exceptions import IncrementalCursorPathHasValueNone

from common import selection, source_file
from common.connection import Connection
from common.vendor import folder_of

FAILED_FOR_GOOD = 65


def collect(source_path: Path, connection: Connection, folder: Path) -> None:
    """Write the rows that changed since the cursors in `folder/collect`, and move the cursors.

    A row that the vendor returns twice is written twice.
    """
    spec = yaml.safe_load(source_path.read_text(encoding="utf-8"))
    fetcher = importlib.import_module(f"kinds.{spec['x-api']}.fetcher")
    with tempfile.TemporaryDirectory() as working:
        pipeline = dlt.pipeline(
            pipeline_name=f"sources_{spec['name']}",
            pipelines_dir=working,
            dataset_name="collect",
            destination=dlt.destinations.filesystem(
                bucket_url=folder.as_uri(),
                layout="{table_name}/{load_id}.{file_id}.{ext}",
                max_state_files=1,
            ),
        )
        source = fetcher.source(source_path, connection)
        # An object or a list in a text column is kept as JSON. Otherwise dlt moves it to a column
        # or a table that the source file does not declare, and leaves the text column empty.
        source.max_table_nesting = 0
        pipeline.run(source, loader_file_format="parquet")


def reason_of(error: BaseException | None) -> str | None:
    """Return why the collection fails every time, or None when running it again can help."""
    while error is not None:
        if isinstance(error, selection.InvalidSelectionError):
            return f"invalid selection: {error}"
        if isinstance(error, CannotCoerceNullException | IncrementalCursorPathHasValueNone):
            return str(error)
        if isinstance(error, DataValidationError):
            # The message of dlt holds values of the row. dlt names a value of another type as a
            # column of its own, such as `created_at__v_text`.
            column = error.column_name.partition("__v_")[0]
            return f"a value of {error.table_name}.{column} does not fit the source file"
        error = error.__cause__ or error.__context__
    return None


def main(arguments: argparse.Namespace) -> None:
    run = json.loads(Path(os.environ["HASH_STAGE_RUN_FILE"]).read_text(encoding="utf-8"))["input"]
    vendor = folder_of(run["integration"]["vendor"])
    connection = Connection(
        secret=os.environ[arguments.secret_from],
        values=dict(pair.split("=", 1) for pair in arguments.values),
        since=arguments.since,
        select=tuple(arguments.select.split(",")) if arguments.select else None,
    )
    try:
        source_path = source_file.source_path(vendor, run["source_version"])
        collect(source_path, connection, Path(os.environ["HASH_STAGE_FOLDER"]))
    except Exception as error:
        reason = reason_of(error)
        if reason is None:
            raise
        Path(os.environ["HASH_STAGE_REASON_FILE"]).write_text(reason, encoding="utf-8")
        sys.exit(FAILED_FOR_GOOD)
