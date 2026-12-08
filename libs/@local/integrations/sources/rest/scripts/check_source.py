# /// script
# requires-python = ">=3.14"
# dependencies = ["pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Checks a vendor's source file against its API description.

    uv run check_source.py github
    uv run check_source.py github --live
    uv run check_source.py github --version 1

Without `--live` the source file is checked against the description in the vendor's folder, and
nothing is downloaded. With `--live` the description is downloaded from the vendor and the
source file is checked against that. The description in the folder is left as it is.

Every column must come from a property that exists, is not deprecated, and has the declared type
and nullability. Every relation must name columns of the file. The script exits with 1 when it
finds an issue.
"""

import argparse
import json
import sys

import yaml
from vendor import Description, Vendor


def check_column(where: str, column: dict, schema: dict, description: Description) -> list[str]:
    """Return the issues of one column, whose origin is followed from the item's `schema`."""
    found = description.walk(schema, column["x-origin"].split(".")[1:])
    if isinstance(found, str):
        return [f"{where}: no property `{found}`"]
    issues = []
    if found.deprecated:
        issues.append(f"{where}: deprecated")
    if column["data_type"] != found.data_type:
        issues.append(
            f"{where}: declared {column['data_type']}, the description has {found.data_type}"
        )
    nullable = column.get("nullable", True)
    if not nullable and not found.required:
        issues.append(f"{where}: declared not null, but the description allows null")
    if nullable and found.required:
        issues.append(f"{where}: declared nullable, but the description never returns null")
    return issues


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Checks a vendor's source file against its API description."
    )
    parser.add_argument("vendor")
    parser.add_argument(
        "--live", action="store_true", help="check against the description the vendor publishes now"
    )
    parser.add_argument(
        "--version", type=int, help="the version of the source file; the newest when omitted"
    )
    arguments = parser.parse_args()

    vendor = Vendor.load(arguments.vendor)
    description = vendor.description()
    if arguments.live:
        live = vendor.live_description()
        present = [path for path in vendor.table_paths() if path in live.spec["paths"]]
        kept = live.kept_for(present, vendor.table_components())
        same = json.dumps(kept, sort_keys=True) == json.dumps(description.spec, sort_keys=True)
        print(
            f"live description {live.spec['info']['version']} from {vendor.settings['description_url']}"
        )
        print(
            f"the description in the folder is {'the same' if same else 'older: run pin_description.py'}"
        )
        description = live

    source_path = vendor.source_path(arguments.version)
    spec = yaml.safe_load(source_path.read_text())
    issues, checked = [], 0
    if source_path.name != f"source.v{spec['x-version']}.yaml":
        issues.append(f"{source_path.name} declares x-version {spec['x-version']}")

    configured = vendor.settings["tables"]
    tables = {table["name"]: table for table in spec["resources"] if "columns" in table}
    inventory = json.loads(vendor.inventory_path.read_text())
    for name, table in tables.items():
        key = table["primary_key"]
        keys = key if isinstance(key, list) else [key]
        try:
            if "endpoint" in table:
                path = configured[name]["path"]
                read = description.item if path in inventory else description.single
                _, schema = read(path)
            elif "x-link" in table:
                path = configured[table["x-link"]["table"]]["path"]
                read = description.item if path in inventory else description.single
                _, schema = read(path)
            else:
                schema = description.component(table["x-origin"])
        except KeyError as error:
            issues.append(f"{name}: {error.args[0]}")
            continue
        for column_name, column in table["columns"].items():
            if "x-origin" not in column:
                # The column marks a row to delete and comes from no property.
                continue
            checked += 1
            where = f"{name}.{column_name} ({column['x-origin']})"
            if "x-parent" in column:
                # The column is copied from the parent's row, so it is checked as the parent's column.
                parent = tables[table["x-parent-table"]]["columns"].get(column["x-parent"])
                expected = {**parent, "x-parent": column["x-parent"]} if parent else None
                if column != expected:
                    issues.append(
                        f"{where}: differs from the parent's column `{column['x-parent']}`"
                    )
            elif "x-link" in table and column_name != next(iter(table["columns"])):
                # The row exists for an element of the array, so only the element is checked.
                array = description.property_of(schema, table["x-link"]["array"])
                element = {} if array is None else description.element(array.schema)
                if "properties" not in element:
                    # The array holds the ids themselves.
                    expected = vendor.settings["scalars"].get(element.get("type"))
                    if column["data_type"] != expected:
                        issues.append(
                            f"{where}: declared {column['data_type']}, the description has {expected}"
                        )
                    continue
                element_column = {**column, "x-origin": "element.id"}
                found = check_column(
                    where, element_column, description.element(element), description
                )
                # A row is only written for an element with an id, whatever the description allows.
                issues += [issue for issue in found if "not null" not in issue]
            else:
                found = check_column(where, column, schema, description)
                if column_name in keys:
                    # A row without its key cannot be written, whatever the description allows.
                    found = [issue for issue in found if "not null" not in issue]
                issues += found

    for name, table in tables.items():
        for reference in table.get("x-references", []):
            target = tables.get(reference["referenced_table"])
            if target is None:
                issues.append(f"{name}: relation `{reference['label']}` names no table of the file")
            elif any(column not in target["columns"] for column in reference["referenced_columns"]):
                issues.append(
                    f"{name}: relation `{reference['label']}` names no column of {target['name']}"
                )
            if any(column not in table["columns"] for column in reference["columns"]):
                issues.append(
                    f"{name}: relation `{reference['label']}` names no column of the table"
                )

    print(
        f"{source_path.name}: checked {checked} columns of {len(tables)} tables, {len(issues)} issues"
    )
    for issue in issues:
        print(" -", issue)
    sys.exit(1 if issues else 0)


if __name__ == "__main__":
    main()
