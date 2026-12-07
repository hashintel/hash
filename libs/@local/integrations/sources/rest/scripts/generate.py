# /// script
# requires-python = ">=3.14"
# dependencies = ["pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Generates a vendor's source file from its API description, its inventory and its settings.

    uv run generate.py github

A table is written for every table that `vendor.yaml` names. A table gets a column for every
plain property of its items and an id column for every object with an id. Its relations are the
ones `vendor.yaml` declares and the ones that follow from how the tables are filled.
"""

import json
import sys

from vendor import Description, Vendor, shared

START = "1970-01-01T00:00:00Z"


def columns_of(item_name: str, schema: dict, description: Description) -> tuple[dict, dict]:
    """Return the columns of a table and the properties left out, each with its reason."""
    columns: dict[str, dict] = {}
    left_out: dict[str, str] = {}
    for name in schema.get("properties", {}):
        found = description.property_of(schema, name)
        if found is None or name.startswith("_"):
            left_out[name] = "links"
        elif found.deprecated:
            left_out[name] = "deprecated"
        elif found.data_type == "reference":
            identifier = description.property_of(found.schema, "id")
            required = found.required and identifier.required
            columns[f"{name}_id"] = {
                "data_type": identifier.data_type,
                **({"nullable": False} if required else {}),
                "x-origin": f"{item_name}.{name}.id",
            }
        else:
            columns[name] = {
                "data_type": found.data_type,
                **({"nullable": False} if found.required else {}),
                "x-origin": f"{item_name}.{name}",
            }
    return columns, left_out


def endpoint_of(table: dict, entry: dict, settings: dict) -> dict:
    """Return the fetch settings of a table, in the form dlt's REST source reads."""
    endpoint: dict = {"path": table["path"]}
    params = dict(table.get("params", {}))
    cursor = {"cursor_path": table.get("cursor", settings["cursor"]), "initial_value": START}
    parent = table.get("parent")
    if parent:
        for placeholder, field in parent.items():
            if placeholder != "table":
                endpoint["path"] = endpoint["path"].replace(
                    f"{{{placeholder}}}", f"{{resources.{parent['table']}.{field}}}"
                )
        # A parent that was deleted since it was collected has no list any more.
        endpoint["response_actions"] = [{"status_code": 404, "action": "ignore"}]
    elif "cursor" in table:
        endpoint["incremental"] = {
            **cursor,
            **({"row_order": table["order"]} if "order" in table else {}),
        }
    elif entry["changes"] == "since":
        params[settings["since_param"]] = {"type": "incremental", **cursor}
    elif entry["changes"] == "sort":
        # The list is read newest first, and reading stops at the first row older than the cursor.
        endpoint["incremental"] = {**cursor, "row_order": "desc"}
    if "selector" in entry:
        endpoint["data_selector"] = entry["selector"]
    if params:
        endpoint["params"] = params
    return endpoint


def relation(label: str, column: str, table: str, referenced: str = "id") -> dict:
    return {
        "label": label,
        "columns": [column],
        "referenced_table": table,
        "referenced_columns": [referenced],
    }


def main() -> None:
    vendor = Vendor.load(sys.argv[1])
    settings = vendor.settings
    description = vendor.description()
    inventory = json.loads(vendor.inventory_path.read_text())
    configured = settings["tables"]

    tables: dict[str, dict] = {}
    schemas: dict[str, dict] = {}
    reasons: dict[str, int] = {}

    # Tables that are read from a list.
    for name, table in configured.items():
        if "path" not in table:
            continue
        item_name, schema = description.item(table["path"])
        schemas[name] = schema
        columns, left_out = columns_of(item_name, schema, description)
        relations = []
        for column, parent_column in table.get("from_parent", {}).items():
            parent = table["parent"]["table"]
            columns = {
                column: {**tables[parent]["columns"][parent_column], "x-parent": parent_column},
                **columns,
            }
            relations.append(relation(parent.removesuffix("s"), column, parent, parent_column))
        tables[name] = {
            "name": name,
            "x-origin": item_name,
            "primary_key": table.get("key", "id"),
            "endpoint": endpoint_of(table, inventory[table["path"]], settings),
            **(
                {
                    "x-parent-table": table["parent"]["table"],
                    "include_from_parent": list(table["from_parent"].values()),
                }
                if "from_parent" in table
                else {}
            ),
            "columns": columns,
            "x-references": relations,
        }
        for reason in left_out.values():
            reasons[reason] = reasons.get(reason, 0) + 1

    # Tables that are filled from objects inside the rows of the tables above.
    for name, table in configured.items():
        if "item" not in table:
            continue
        columns, _ = columns_of(table["item"], description.component(table["item"]), description)
        places = [
            {"table": other, "path": path}
            for other, paths in table.get("embedded_in", {}).items()
            for path in paths
        ]
        for other, schema in schemas.items():
            for property_name in schema.get("properties", {}):
                found = description.property_of(schema, property_name)
                if found.component not in table.get("embedded", []) or found.deprecated:
                    continue
                places.append({"table": other, "path": property_name})
                if f"{property_name}_id" in tables[other]["columns"]:
                    tables[other]["x-references"].append(
                        relation(property_name, f"{property_name}_id", name)
                    )
        tables[name] = {
            "name": name,
            "x-origin": table["item"],
            "primary_key": table.get("key", "id"),
            "x-embedded": places,
            "columns": columns,
            "x-references": [],
        }

    # Tables with one row for every element of an array of another table's rows.
    for name, table in configured.items():
        link = table.get("link")
        if link is None:
            continue
        origin = tables[link["table"]]["x-origin"]
        tables[name] = {
            "name": name,
            "x-origin": origin,
            "primary_key": [link["left"], link["right"]],
            "x-link": {"table": link["table"], "array": link["array"]},
            "columns": {
                link["left"]: {
                    "data_type": "bigint",
                    "nullable": False,
                    "x-origin": f"{origin}.id",
                },
                link["right"]: {
                    "data_type": "bigint",
                    "nullable": False,
                    "x-origin": f"{origin}.{link['array']}.id",
                },
            },
            "x-references": [
                relation(link["table"].removesuffix("s"), link["left"], link["table"]),
                relation(link["to"].removesuffix("s"), link["right"], link["to"]),
            ],
        }

    for declared in settings.get("relations", []):
        tables[declared["table"]]["x-references"].append({
            key: value for key, value in declared.items() if key != "table"
        })
    resources = []
    for name in configured:
        table = tables[name]
        if not table["x-references"]:
            del table["x-references"]
        resources.append(table)

    source = {
        "name": settings["name"],
        "x-version": 1,
        "client": {
            "base_url": settings["url"],
            "headers": settings["headers"],
            "paginator": settings["paginator"],
        },
        "resource_defaults": {
            "endpoint": {"params": {settings["page_size_param"]: settings["page_size"]}}
        },
        "resources": resources,
    }
    header = (
        f"# Generated by generate.py from {vendor.description_path.name}, "
        f"{vendor.inventory_path.name} and vendor.yaml. Do not edit by hand.\n"
    )
    shared.write_next_version(vendor.folder, source, "endpoint", header)

    column_count = sum(len(table["columns"]) for table in resources)
    relation_count = sum(len(table.get("x-references", [])) for table in resources)
    print(f"{len(resources)} tables, {column_count} columns, {relation_count} relations")
    print("properties left out:", reasons or "none")


if __name__ == "__main__":
    main()
