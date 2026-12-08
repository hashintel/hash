"""Generates a vendor's source file from its API description, its inventory and its settings.

A table is written for every table that `vendor.yaml` names and does not list under `skip`. A
table gets a column for every plain property of its items and an id column for every object with
an id. Its relations are the ones `vendor.yaml` declares and the ones that follow from how the
tables are filled.
"""

import argparse
import json
import sys

from common import source_file
from common.vendor import Vendor
from dlt.common.normalizers.naming.snake_case import NamingConvention

from kinds.rest.description import Description, description_path, pinned

# dlt writes a column under this form of its name, so the file names it the same way.
snake = NamingConvention().normalize_identifier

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
            columns[snake(f"{name}_id")] = {
                "data_type": identifier.data_type,
                **({"nullable": False} if required else {}),
                "x-origin": f"{item_name}.{name}.id",
            }
        else:
            columns[snake(name)] = {
                "data_type": found.data_type,
                **({"nullable": False} if found.required else {}),
                "x-origin": f"{item_name}.{name}",
            }
    return columns, left_out


def endpoint_of(table: dict, entry: dict, settings: dict) -> dict:
    """Return the fetch settings of a table, in the form dlt's REST source reads."""
    endpoint: dict = {"path": table["path"]}
    params = dict(table.get("params", {}))
    cursor = {"cursor_path": table.get("cursor", settings.get("cursor")), "initial_value": START}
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


def filled_from(table: dict) -> list[str]:
    """Return the tables that `table` cannot be filled without."""
    link = table.get("link", {})
    return [
        *([table["parent"]["table"]] if "parent" in table else []),
        *(name for name in (link.get("table"), link.get("to")) if name),
        *table.get("embedded_in", {}),
        *([table["deletes"]] if "deletes" in table else []),
    ]


def collected(settings: dict) -> dict[str, dict]:
    """Return the tables of `vendor.yaml` that it does not list under `skip`.

    A table that is filled from a skipped table has to be skipped with it.
    """
    skipped = set(settings.get("skip") or [])
    unknown = skipped - settings["tables"].keys()
    if unknown:
        sys.exit(f"`skip` names tables that `tables` does not define: {sorted(unknown)}")
    tables = {name: table for name, table in settings["tables"].items() if name not in skipped}
    for name, table in tables.items():
        missing = sorted(skipped.intersection(filled_from(table)))
        if missing:
            sys.exit(f"{name} is filled from {missing}, which `skip` lists: skip {name} as well")
    return tables


def add_declared_relations(settings: dict, tables: dict[str, dict]) -> int:
    """Add the relations that `vendor.yaml` declares and return how many refer to a skipped table.

    A relation from or to a skipped table is left out. The column that holds the id stays.
    """
    without_table = 0
    for declared in settings.get("relations", []):
        if declared["table"] not in tables:
            continue
        if declared["referenced_table"] not in tables:
            without_table += 1
            continue
        tables[declared["table"]]["x-references"].append({
            key: value for key, value in declared.items() if key != "table"
        })
    return without_table


def relation(label: str, column: str, table: str, referenced: str = "id") -> dict:
    return {
        "label": label,
        "columns": [column],
        "referenced_table": table,
        "referenced_columns": [referenced],
    }


def main(vendor: Vendor, _arguments: argparse.Namespace) -> None:
    settings = vendor.settings
    description = pinned(vendor)
    inventory = json.loads(vendor.inventory_path.read_text())
    configured = collected(settings)

    tables: dict[str, dict] = {}
    schemas: dict[str, dict] = {}
    reasons: dict[str, int] = {}

    # Tables that are read from a list.
    for name, table in configured.items():
        if "path" not in table and "python" not in table:
            continue
        if "python" in table:
            # A Python function of the vendor's folder yields the items.
            tables[name] = {
                "name": name,
                "x-fetch-only": True,
                "x-python": table["python"],
                "x-references": [],
            }
            continue
        entry = inventory.get(table["path"], {"changes": "none"})
        if table.get("fetch_only"):
            # The list is read for the rows of another table and is not a table itself.
            tables[name] = {
                "name": name,
                "x-fetch-only": True,
                "endpoint": endpoint_of(table, entry, settings),
                "x-references": [],
            }
            continue
        # A path that is no list returns one object, which is read once per row of a parent.
        read = description.item if table["path"] in inventory else description.single
        item_name, schema = read(table["path"])
        schemas[name] = schema
        columns, left_out = columns_of(item_name, schema, description)
        key = table.get("key", "id")
        for column in key if isinstance(key, list) else [key]:
            if column in columns:
                # A row without its key cannot be written, whatever the description allows.
                origin = columns[column].pop("x-origin")
                columns[column] = {**columns[column], "nullable": False, "x-origin": origin}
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
            "primary_key": key,
            "endpoint": endpoint_of(table, entry, settings),
            **({"x-parent-table": table["parent"]["table"]} if "parent" in table else {}),
            **(
                {"include_from_parent": list(table["from_parent"].values())}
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
                if snake(f"{property_name}_id") in tables[other]["columns"]:
                    tables[other]["x-references"].append(
                        relation(snake(property_name), snake(f"{property_name}_id"), name)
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
        left_type = tables[link["table"]]["columns"]["id"]["data_type"]
        array = description.property_of(schemas[link["table"]], link["array"])
        element = description.element(array.schema)
        if "properties" in element:
            right_type = description.property_of(element, "id").data_type
            right_origin = f"{origin}.{link['array']}.id"
        else:
            # The array holds the ids themselves.
            right_type = settings["scalars"][element["type"]]
            right_origin = f"{origin}.{link['array']}"
        tables[name] = {
            "name": name,
            "x-origin": origin,
            "primary_key": [link["left"], link["right"]],
            "x-link": {"table": link["table"], "array": link["array"]},
            "columns": {
                link["left"]: {
                    "data_type": left_type,
                    "nullable": False,
                    "x-origin": f"{origin}.id",
                },
                link["right"]: {
                    "data_type": right_type,
                    "nullable": False,
                    "x-origin": right_origin,
                },
            },
            "x-references": [
                relation(link["table"].removesuffix("s"), link["left"], link["table"]),
                relation(link["to"].removesuffix("s"), link["right"], link["to"]),
            ],
        }

    # A table whose rows can be deleted gets the column that marks a row to delete.
    for name, table in configured.items():
        if "deletes" in table:
            tables[name]["x-deletes"] = table["deletes"]
            tables[name]["columns"]["deleted"] = {"data_type": "bool", "hard_delete": True}

    without_table = add_declared_relations(settings, tables)
    resources = []
    for name in configured:
        table = tables[name]
        if not table["x-references"]:
            del table["x-references"]
        resources.append(table)

    source = {
        "name": settings["name"],
        "x-version": 1,
        "x-api": "rest",
        "x-generated-from": source_file.digests([
            vendor.folder / "vendor.yaml",
            description_path(vendor),
            vendor.inventory_path,
        ]),
        "client": {
            "base_url": settings["url"],
            **({"headers": settings["headers"]} if "headers" in settings else {}),
            "auth": settings["auth"],
            "paginator": settings["paginator"],
        },
        **(
            {
                "resource_defaults": {
                    "endpoint": {"params": {settings["page_size_param"]: settings["page_size"]}}
                }
            }
            if "page_size_param" in settings
            else {}
        ),
        "resources": resources,
    }
    header = (
        f"# Generated by the generate step from vendor.yaml, {description_path(vendor).name} and "
        f"{vendor.inventory_path.name}. Do not edit by hand.\n"
    )
    source_file.write_next_version(vendor.folder, source, header)

    loaded = [table for table in resources if "columns" in table]
    column_count = sum(len(table["columns"]) for table in loaded)
    relation_count = sum(len(table.get("x-references", [])) for table in loaded)
    print(f"{len(loaded)} tables, {column_count} columns, {relation_count} relations")
    print("properties left out:", reasons or "none")
    print(f"relations left out, because their table is skipped: {without_table}")
