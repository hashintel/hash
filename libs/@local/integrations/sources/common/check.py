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

The step writes no file, and exits with 1 on a breaking difference or an issue of a reference.
Without a vendor's name it checks every vendor.
"""

import argparse
import importlib
import sys

import yaml

from common import source_file
from common.vendor import VENDORS, Vendor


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


def passes(vendor: Vendor, arguments: argparse.Namespace) -> bool:
    """Print what the check finds for one vendor, and return whether the vendor passes."""
    source_path = vendor.source_path(arguments.version)
    name = f"{vendor.folder.name}/{source_path.name}"
    spec = yaml.safe_load(source_path.read_text())
    generate = importlib.import_module(f"kinds.{vendor.kind}.generate")
    against = "what the vendor publishes now" if arguments.live else "the description in the folder"
    try:
        generated = generate.current(vendor, live=arguments.live, secret_from=arguments.secret_from)
    except KeyError as error:
        print(f"{name} cannot be generated from {against}: {error.args[0]}")
        return False

    issues = reference_issues(spec)
    if source_path.name != f"source.v{spec['x-version']}.yaml":
        issues.append(f"{source_path.name} declares x-version {spec['x-version']}")
    changes = source_file.changes_between(spec, generated)
    breaking = [description for kind, description in changes if kind == "breaking"]
    additive = [description for kind, description in changes if kind == "additive"]

    tables = [table for table in spec["resources"] if "columns" in table]
    columns = sum(len(table["columns"]) for table in tables)
    print(
        f"{name}: {columns} columns of {len(tables)} tables against {against}: "
        f"{len(breaking)} breaking and {len(additive)} additive differences, {len(issues)} issues"
    )
    for description in breaking:
        print(f"  breaking  {description}")
    for description in additive:
        print(f"  additive  {description}")
    for issue in issues:
        print(f"  issue     {issue}")
    return not breaking and not issues


def main(arguments: argparse.Namespace) -> None:
    """Check the vendor that `arguments` names, or every vendor when they name none."""
    names = (
        [arguments.vendor]
        if arguments.vendor
        else sorted(path.parent.name for path in VENDORS.glob("*/vendor.yaml"))
    )
    failed = [name for name in names if not passes(Vendor.load(name), arguments)]
    sys.exit(1 if failed else 0)
