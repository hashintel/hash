# /// script
# requires-python = ">=3.14"
# dependencies = ["dlt>=1.30,<2", "graphql-core>=3.2,<4", "pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Checks a vendor's source file against its schema.

    uv run check_source.py linear
    uv run check_source.py linear --live

Without `--live` the source file is checked against the schema in the vendor's folder, and no
API is called. With `--live` the schema is downloaded from the vendor's endpoint and the source
file is checked against that, so the check shows what the vendor has changed since the schema
in the folder was downloaded. The schema in the folder is left as it is.

Every column must come from a field that exists, is not deprecated, and has the declared type
and nullability. Every relation must name a table of the file. The script exits with 1 when it
finds an issue.
"""

import argparse
import sys

import yaml
from graphql import GraphQLEnumType, print_schema
from live import live_schema
from vendor import Vendor, shape


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Checks a vendor's source file against its schema."
    )
    parser.add_argument("vendor")
    parser.add_argument(
        "--live", action="store_true", help="check against the vendor's live schema"
    )
    parser.add_argument(
        "--version", type=int, help="the version of the source file; the newest when omitted"
    )
    parser.add_argument(
        "--secret-from", metavar="VARIABLE", help="the environment variable that holds a key"
    )
    arguments = parser.parse_args()

    vendor = Vendor.load(arguments.vendor)
    if arguments.live:
        schema = live_schema(vendor, arguments.secret_from)
        same = print_schema(schema) + "\n" == vendor.schema_path.read_text()
        print(f"live schema of {vendor.settings['url']}")
        print(f"the schema in the folder is {'the same' if same else 'older: run pin_schema.py'}")
    else:
        schema = vendor.schema()
    source_path = vendor.source_path(arguments.version)
    spec = yaml.safe_load(source_path.read_text())
    scalars = vendor.settings["scalars"]
    issues, checked = [], 0
    if source_path.name != f"source.v{spec['x-version']}.yaml":
        issues.append(f"{source_path.name} declares x-version {spec['x-version']}")

    for table in spec["resources"]:
        for name, column in table["columns"].items():
            checked += 1
            where = f"{table['name']}.{name} ({column['x-origin']})"
            type_name, *path = column["x-origin"].split(".")
            current = schema.type_map.get(type_name)
            required, is_list, deprecated = True, False, None
            for field_name in path:
                field = getattr(current, "fields", {}).get(field_name)
                if field is None:
                    issues.append(f"{where}: no field `{field_name}`")
                    current = None
                    break
                deprecated = deprecated or field.deprecation_reason
                current, field_required, is_list = shape(field.type)
                required = required and field_required
            if current is None:
                continue
            if deprecated:
                issues.append(f"{where}: deprecated: {deprecated}")
            if is_list:
                accepted = "json"
            elif isinstance(current, GraphQLEnumType):
                accepted = "text"
            else:
                accepted = scalars.get(current.name)
            if column["data_type"] != accepted:
                issues.append(
                    f"{where}: declared {column['data_type']}, the schema has {current.name}"
                )
            nullable = column.get("nullable", True)
            if not nullable and not required:
                issues.append(f"{where}: declared not null, but the schema allows null")
            if nullable and required:
                issues.append(f"{where}: declared nullable, but the schema never returns null")

    tables = {table["name"] for table in spec["resources"]}
    for table in spec["resources"]:
        for reference in table.get("x-references", []):
            if reference["referenced_table"] not in tables:
                issues.append(
                    f"{table['name']}: relation `{reference['label']}` names no table of the file"
                )
            if any(column not in table["columns"] for column in reference["columns"]):
                issues.append(
                    f"{table['name']}: relation `{reference['label']}` names no column of the table"
                )

    print(
        f"{source_path.name}: checked {checked} columns of {len(tables)} tables, "
        f"{len(issues)} issues"
    )
    for issue in issues:
        print(" -", issue)
    sys.exit(1 if issues else 0)


if __name__ == "__main__":
    main()
