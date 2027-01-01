"""Checks a version of a vendor's source file against the vendor's API description.

The source file is generated again in memory and compared with the version. It is generated from
the description in the vendor's folder, or with `--live` from the one the vendor publishes now,
which shows what the vendor has changed since the description was pinned.

A breaking difference means that the version relies on something the description no longer
supports: a field that is gone or deprecated, another type, another nullability. An additive
difference is something the next version would take over, such as a new field.

The step also checks every reference without any data: its table exists, the column on each
side exists, and the two columns have the same type. Whether the values find a row is checked by
the run step, on collected data.

The step also tries every selection of one node, and the selection of all: it builds the dlt
source, without a request, and compares the lists that would be read with what the source file
says.

The step also compares the bytes. A source file records the digests of the three files it was
generated from. While those files are the same, the generate step has to write the very same
file again, byte for byte: if it does not, the generator has changed. When one of the three
files has changed, the newest version has to be what the generate step writes now, and has to
record the new digests.

The step also compares `tables.md`, the page of the tables for a person to read, with what the
tables step writes from the newest source file.

For a vendor whose `vendor.yaml` has a `types` block, the step also checks that the block fits
the newest source file and can be written as a dbt project, and it writes the block's types and
its dbt project to nowhere, so that an error of those steps shows. A vendor's `faults.yaml`
lists changes to the block that this part of the check has to find.

The step writes no file, and exits with 1 on a breaking difference or an issue.
Without a vendor's name it checks every vendor.
"""

import argparse
import difflib
import importlib
import json
import sys
from pathlib import Path

import yaml
from dlt.common.normalizers.naming.snake_case import NamingConvention

from common import dbt, selection, source_file
from common.connection import Connection
from common.tables import PAGE, page_of
from common.vendor import RefusedError, Vendor, merged, vendor_names


def reference_issues(spec: dict) -> list[str]:
    """Return what is wrong with the references of a source file, without any data.

    A reference must name a table of the file and a column on each side, and the two columns
    must have the same type. Then the join is possible.
    """
    tables = {table["name"]: table for table in spec["resources"] if "columns" in table}
    issues = []
    for name, table in tables.items():
        for reference in table.get("x-references", []):
            label = f"{name}: reference `{reference['label']}`"
            target = tables.get(reference["referenced_table"])
            if target is None:
                issues.append(f"{label} names no table of the file")
                continue
            if any(column not in table["columns"] for column in reference["columns"]):
                issues.append(f"{label} names no column of the table")
                continue
            if any(column not in target["columns"] for column in reference["referenced_columns"]):
                issues.append(f"{label} names no column of {target['name']}")
                continue
            for column, referenced in zip(
                reference["columns"], reference["referenced_columns"], strict=True
            ):
                here = table["columns"][column]["data_type"]
                there = target["columns"][referenced]["data_type"]
                if here != there:
                    issues.append(
                        f"{label}: {column} is {here}, {target['name']}.{referenced} is {there}"
                    )
    return issues


def structure_issues(spec: dict) -> list[str]:
    """Return what is wrong with the tables of a source file by themselves.

    These hold for any source file, however it was generated. A key column must exist and must
    not be null, or a row cannot be told from another. A label must name one reference of its
    table, because two versions of a file are compared by label. A name must be the one dlt
    writes, or the declared table or column is not the one that gets the data.
    """
    issues = []
    for table in spec["resources"]:
        name = table["name"]
        if snake(name) != name:
            issues.append(f"{name}: dlt writes the table as {snake(name)}")
        if "columns" not in table:
            continue
        key = table["primary_key"]
        for column in [key] if isinstance(key, str) else key:
            if column not in table["columns"]:
                issues.append(f"{name}: the key names {column}, which is no column")
            elif table["columns"][column].get("nullable", True):
                issues.append(f"{name}.{column} is in the key and can be null")
        issues += [
            f"{name}.{column}: dlt writes the column as {snake(column)}"
            for column in table["columns"]
            if snake(column) != column
        ]
        labels = [reference["label"] for reference in table.get("x-references", [])]
        issues += [
            f"{name}: {labels.count(label)} references have the label `{label}`"
            for label in dict.fromkeys(labels)
            if labels.count(label) > 1
        ]
    return issues


def selection_issues(source_path: Path, spec: dict) -> tuple[list[str], int]:
    """Return where a fetcher does not follow a selection, and how many selections were tried.

    Every node of the source file's tree is selected by itself, and then all together. For each
    selection a dlt source is built, without a request, and the lists it would read and the
    tables it would store are compared with what the source file says. A selection of
    something that cannot be stored must be refused.
    """
    try:
        tree = selection.nodes(spec)
    except selection.InvalidSelectionError as error:
        return [str(error)], 0
    fetcher = importlib.import_module(f"kinds.{spec['x-api']}.fetcher")
    values = dict.fromkeys(source_file.path_values(spec), "value")
    cases: list[tuple[str, ...] | None] = [(node.path,) for node in tree if node.stored]
    cases.append(None)
    issues = []
    for select in cases:
        expected = selection.plan(spec, select)
        built = fetcher.source(source_path, Connection(values=values, select=select))
        read = fetcher.reads(built)
        stored = {resource.table_name for resource in built.selected_resources.values()}
        label = "everything" if select is None else select[0]
        if read != expected.lists:
            issues.append(
                f"selection `{label}` reads {sorted(read)}, the file says {sorted(expected.lists)}"
            )
        if stored != expected.tables:
            issues.append(
                f"selection `{label}` stores {sorted(stored)}, "
                f"the file says {sorted(expected.tables)}"
            )
    for refused in ["no_such_table", *(node.path for node in tree if not node.stored)]:
        try:
            selection.plan(spec, (refused,))
        except selection.InvalidSelectionError:
            continue
        issues.append(f"selection `{refused}` is not refused")
    return issues, len(cases)


REFUSED = "refusals.yaml"
FAULTS = "faults.yaml"
# How many entries an issue names before it counts the rest.
NAMED = 3
# How many of the lines that differ are shown.
SHOWN = 12

# The form of a name under which dlt writes a table or a column.
snake = NamingConvention().normalize_identifier


def inventory_issues(vendor: Vendor) -> list[str]:
    """Return how the vendor's inventory differs from what the inventory step writes now.

    The generate step reads the inventory from its file, so a change to the inventory step
    shows only when the step is run again. This runs it in memory, on the description in the
    vendor's folder. Where the folder keeps a part of the description, the entries of that
    part are compared.
    """
    inventory = importlib.import_module(f"kinds.{vendor.kind}.inventory")
    stored = json.loads(vendor.inventory_path.read_text())
    rebuilt, whole = inventory.current(vendor)
    differing = sorted(name for name, entry in rebuilt.items() if stored.get(name) != entry)
    if whole:
        differing += sorted(stored.keys() - rebuilt.keys())
    if not differing:
        return []
    named = ", ".join(differing[:NAMED])
    more = f" and {len(differing) - NAMED} more" if len(differing) > NAMED else ""
    file_name = vendor.inventory_path.name
    return [f"{file_name} is not what the inventory step writes now, for {named}{more}"]


def refusal_issues(vendor: Vendor) -> tuple[list[str], int]:
    """Return where the generate step does not refuse a case of the vendor's `refusals.yaml`.

    A case lays a change over the vendor's settings, over its description, or over both, so
    that no source file can be made from them. The generate step has to end with a message
    that holds the case's `message`. A source file is an issue, and so is any other end: an
    error that is no message says nothing to the person who wrote the settings.

    The second value is the number of cases. A vendor without the file has none.
    """
    path = vendor.folder / REFUSED
    if not path.exists():
        return [], 0
    generate = importlib.import_module(f"kinds.{vendor.kind}.generate")
    cases = yaml.safe_load(path.read_text())
    issues = []
    for case in cases:
        settings = merged(vendor.settings, case.get("settings", {}))
        try:
            generate.changed(Vendor.of(vendor.folder, settings), case.get("description", {}))
        except RefusedError as error:
            ended = str(error)
        except Exception as error:  # ruff: ignore[blind-except]
            issues.append(
                f"`{case['case']}` ends with an error of the code: {type(error).__name__}: {error}"
            )
            continue
        else:
            issues.append(f"`{case['case']}` is not refused")
            continue
        if case["message"] not in ended:
            issues.append(f"`{case['case']}` ends with `{ended}`, without `{case['message']}`")
    return issues, len(cases)


def fault_issues(vendor: Vendor, spec: dict) -> tuple[list[str], int]:
    """Return which cases of the vendor's `faults.yaml` the check on its types does not find.

    A case lays a change over the vendor's settings so that the `types` block is wrong. The
    check has to find an issue that holds the case's `issue`.

    The second value is the number of cases. A vendor without the file has none.
    """
    path = vendor.folder / FAULTS
    if not path.exists():
        return [], 0
    cases = yaml.safe_load(path.read_text())
    issues = []
    for case in cases:
        changed = Vendor.of(vendor.folder, merged(vendor.settings, case["settings"]))
        found = dbt.issues_of(changed, spec)
        if not any(case["issue"] in issue for issue in found):
            ended = f"`{'`, `'.join(found)}`" if found else "nothing"
            issues.append(f"`{case['case']}` finds {ended}, without `{case['issue']}`")
    return issues, len(cases)


def same_bytes(
    vendor: Vendor, source_path: Path, spec: dict, generated: dict
) -> tuple[str, list[str]]:
    """Return how the file compares, byte for byte, with what the generate step writes now.

    The first value says it in a few words, for the summary. The second holds the issues: the
    reason, and the first lines that differ.
    """
    generate = importlib.import_module(f"kinds.{vendor.kind}.generate")
    recorded, now = spec["x-generated-from"], generated["x-generated-from"]
    changed = sorted(
        name for name in recorded.keys() | now.keys() if recorded.get(name) != now.get(name)
    )
    # The digests are compared above, so the two texts are compared with the file's own.
    again = {**generated, "x-version": spec["x-version"], "x-generated-from": recorded}
    stored, written = (
        source_path.read_text(encoding="utf-8"),
        source_file.rendered(again, generate.header(vendor)),
    )
    newest = source_path == vendor.source_path()
    if stored == written:
        if changed and newest:
            issue = (
                f"{', '.join(changed)} changed since the file was generated: run the generate "
                "step, which writes the newest version again in place"
            )
            return f"the same bytes, though {', '.join(changed)} changed since", [issue]
        if changed:
            return f"the same bytes, though {', '.join(changed)} changed since", []
        return "the same bytes when generated again", []
    if changed and not newest:
        return f"not generated again: {', '.join(changed)} changed since", []
    reason = (
        f"{', '.join(changed)} changed since the file was generated, and the generate step now "
        "writes another file: run it"
        if changed
        else "the generate step writes another file from the same three files: the generator changed"
    )
    lines = difflib.unified_diff(
        stored.splitlines(), written.splitlines(), "stored", "generated", n=0, lineterm=""
    )
    differing = [line for line in lines if not line.startswith(("---", "+++"))]
    shown = [f"    {line}" for line in differing[:SHOWN]]
    more = [f"    and {len(differing) - SHOWN} more lines"] if len(differing) > SHOWN else []
    return "other bytes when generated again", [reason, *shown, *more]


def passes(vendor: Vendor, arguments: argparse.Namespace) -> bool:
    """Print what the check finds for one vendor, and return whether the vendor passes."""
    source_path = vendor.source_path(arguments.version)
    name = f"{vendor.folder.name}/{source_path.name}"
    spec = yaml.safe_load(source_path.read_text())
    generate = importlib.import_module(f"kinds.{vendor.kind}.generate")
    against = "what the vendor publishes now" if arguments.live else "the description in the folder"
    try:
        generated = generate.current(vendor, live=arguments.live, secret_from=arguments.secret_from)
    except RefusedError as error:
        print(f"{name} cannot be generated from {against}: {error}")
        return False

    issues = reference_issues(spec) + structure_issues(spec)
    if source_path.name != f"source.v{spec['x-version']}.yaml":
        issues.append(f"{source_path.name} declares x-version {spec['x-version']}")
    of_selection, selections = selection_issues(source_path, spec)
    issues += of_selection
    bytes_summary = refusals_summary = faults_summary = ""
    if not arguments.live:
        issues += inventory_issues(vendor)
        of_refusals, refusals = refusal_issues(vendor)
        issues += of_refusals
        refusals_summary = f"{refusals} refusals, " if refusals else ""
        summary, of_bytes = same_bytes(vendor, source_path, spec, generated)
        bytes_summary = f"{summary}, "
        issues += of_bytes[:1]
        details = of_bytes[1:]
        page = vendor.folder / PAGE
        if source_path == vendor.source_path() and (
            not page.exists() or page.read_text() != page_of(source_path)
        ):
            issues.append(f"{PAGE} is not what the tables step writes now: run it")
        if source_path == vendor.source_path():
            issues += dbt.issues_of(vendor, spec)
            of_faults, faults = fault_issues(vendor, spec)
            issues += of_faults
            faults_summary = f"{faults} faults, " if faults else ""
    else:
        details = []
    changes = source_file.changes_between(spec, generated)
    breaking = [description for kind, description in changes if kind == "breaking"]
    additive = [description for kind, description in changes if kind == "additive"]

    tables = [table for table in spec["resources"] if "columns" in table]
    columns = sum(len(table["columns"]) for table in tables)
    print(
        f"{name}: {columns} columns of {len(tables)} tables against {against}: "
        f"{len(breaking)} breaking and {len(additive)} additive differences, "
        f"{bytes_summary}{selections} selections, {refusals_summary}{faults_summary}"
        f"{len(issues)} issues"
    )
    for description in breaking:
        print(f"  breaking  {description}")
    for description in additive:
        print(f"  additive  {description}")
    for issue in issues:
        print(f"  issue     {issue}")
    for line in details:
        print(line)
    return not breaking and not issues


def main(arguments: argparse.Namespace) -> None:
    """Check the vendor that `arguments` names, or every vendor when they name none."""
    names = [arguments.vendor] if arguments.vendor else vendor_names()
    failed = [name for name in names if not passes(Vendor.load(name), arguments)]
    sys.exit(1 if failed else 0)
