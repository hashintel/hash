"""Generates a vendor's source file from its API description, its inventory and its settings.

A table is written for every table that `vendor.yaml` names and does not list under `skip`. A
table gets a column for every plain property of its items and an id column for every object with
an id. Its references are the ones `vendor.yaml` declares and the ones that follow from how the
tables are filled.
"""

import argparse
import json
import sys

from common import source_file
from common.vendor import RefusedError, Vendor, merged
from dlt.common.normalizers.naming.snake_case import NamingConvention

from kinds.rest import description as description_of
from kinds.rest import inventory as inventory_of
from kinds.rest.description import Description, description_path, pinned

# dlt writes a column under this form of its name, so the file names it the same way.
snake = NamingConvention().normalize_identifier


def untyped(where: str) -> str:
    """Return the message for a property that can be plain and has no one type."""
    return (
        f"{where} can be a plain value, and `scalars` gives it no one type: "
        "the generate step has no column for it"
    )


def columns_of(item_name: str, schema: dict, description: Description) -> tuple[dict, dict]:
    """Return the columns of a table and the properties left out, each with its reason.

    An object with an id and a plain field can ask for the same column, as `author` and
    `author_id` do. The plain field is the column then, because it holds the id already. Any
    other two properties that ask for the same column are refused.
    """
    columns: dict[str, dict] = {}
    left_out: dict[str, str] = {}
    # The property that each column is read from, and whether that property is an object.
    given_by: dict[str, tuple[str, bool]] = {}
    prefix = description.settings.get("left_out_prefix")
    field = description.settings["identifier"]
    for name in schema.get("properties", {}):
        found = description.property_of(schema, name)
        if found is None or (prefix and name.startswith(prefix)):
            left_out[name] = "prefix"
            continue
        if found.deprecated:
            left_out[name] = "deprecated"
            continue
        if found.untyped:
            raise RefusedError(untyped(f"{item_name}.{name}"))
        is_object = found.data_type == "reference"
        if is_object:
            # An object without the field that identifies it ends the step here.
            identifier = description.property_of(found.schema, field)
            required = found.required and identifier.required  # ty: ignore[unresolved-attribute]
            column = snake(f"{name}_id")
            declared = {
                "data_type": identifier.data_type,  # ty: ignore[unresolved-attribute]
                **({"nullable": False} if required else {}),
                "x-origin": f"{item_name}.{name}.{field}",
            }
        else:
            column = snake(name)
            declared = {
                "data_type": found.data_type,
                **({"nullable": False} if found.required else {}),
                "x-origin": f"{item_name}.{name}",
            }
        taken = given_by.get(column)
        if taken and taken[1] == is_object:
            raise RefusedError(
                f"{item_name}: {taken[0]} and {name} would both be the column {column}"
            )
        if taken and is_object:
            left_out[name] = "same column as a plain field"
            continue
        if taken:
            left_out[taken[0]] = "same column as a plain field"
        given_by[column] = (name, is_object)
        columns[column] = declared
    return columns, left_out


def named_columns(
    table_name: str, item_name: str, schema: dict, named: dict[str, str], description: Description
) -> dict[str, dict]:
    """Return the columns that `vendor.yaml` reads from deeper inside an item, by their path.

    `payload.mimeType` is a property of an object of the item. `payload.headers.Subject` is the
    value of the element with the name `Subject` in a list of names and values. Such a column can
    always be null.
    """
    columns: dict[str, dict] = {}
    for column, path in named.items():
        steps = path.split(".")
        found = description.walk(schema, steps)
        if isinstance(found, str) and len(steps) > 1:
            # The last step is no property: it names an element of a list of names and values.
            pairs = description.walk(schema, steps[:-1])
            element = {} if isinstance(pairs, str) else description.element(pairs.schema)
            found = (
                description.property_of(element, "value")
                if "name" in element.get("properties", {})
                else None
            )
        if found is None or isinstance(found, str):
            raise RefusedError(f"{table_name}.{column}: the description has nothing at {path}")
        if found.untyped:
            raise RefusedError(untyped(f"{table_name}.{column}, read at {path},"))
        columns[column] = {"data_type": found.data_type, "x-origin": f"{item_name}.{path}"}
    return columns


def endpoint_of(table: dict, entry: dict, settings: dict) -> dict:
    """Return the fetch settings of a table, in the form dlt's REST source reads."""
    endpoint: dict = {"path": table["path"]}
    # These three are settings of dlt's REST source, under the names it gives them.
    for setting, of_dlt in (("method", "method"), ("body", "json"), ("paginator", "paginator")):
        if setting in table:
            endpoint[of_dlt] = table[setting]
    changes = settings.get("changes", {})
    params = dict(table.get("params", {}))
    cursor = {
        "cursor_path": table.get("cursor", changes.get("cursor")),
        "initial_value": changes.get("start"),
    }
    parent = table.get("parent")
    if parent:
        if "cursor" in table:
            # Each request is for one row of the parent, and a cursor is kept per list.
            raise RefusedError(
                f"{table['path']} is read per row of {parent['table']}: "
                "it cannot be read from a `cursor`"
            )
        for placeholder, field in parent.items():
            if placeholder == "table":
                continue
            of_parent = f"{{resources.{parent['table']}.{field}}}"
            if f"{{{placeholder}}}" in endpoint["path"]:
                endpoint["path"] = endpoint["path"].replace(f"{{{placeholder}}}", of_parent)
            else:
                # A name that the path does not hold is a query parameter.
                params[placeholder] = of_parent
        # A parent that was deleted since it was collected has no list any more. `absent` names
        # the answer that says so, which dlt then ignores.
        absent = [
            {**answer, "action": "ignore"} for answer in settings["connection"].get("absent", [])
        ]
        if absent:
            endpoint["response_actions"] = absent
    elif "cursor" in table:
        endpoint["incremental"] = {
            **cursor,
            **({"row_order": table["order"]} if "order" in table else {}),
            **({"lag": table["lag"]} if "lag" in table else {}),
        }
    elif entry["changes"] == "since":
        params[changes["since_param"]] = {"type": "incremental", **cursor}
    elif entry["changes"] == "sort":
        # The list is read newest first, and reading stops at the first row older than the cursor.
        # So the list has to be sorted by its change time, which only `params` can ask for.
        sort, value = changes.get("sort_param"), changes.get("sort_value")
        if sort is None or params.get(sort) != value:
            raise RefusedError(
                f"{table['path']} is read newest first: its `params` have to sort it by "
                f"`{sort}: {value}`, as `changes` names"
            )
        endpoint["incremental"] = {**cursor, "row_order": "desc"}
    # An answer that says the tenant may not read the list is no failure: there are no rows.
    # dlt ignores an answer of this status code whose text holds this content.
    refused = [{**answer, "action": "ignore"} for answer in table.get("refused", [])]
    if refused:
        endpoint["response_actions"] = [*endpoint.get("response_actions", []), *refused]
    # An answer that says the request failed, whatever its status code, fails the collection.
    # It comes after the answers to ignore, so that one of those is still no failure.
    failed = [{**answer, "action": "fail"} for answer in settings["connection"].get("failed", [])]
    if failed:
        endpoint["response_actions"] = [*endpoint.get("response_actions", []), *failed]
    if "selector" in entry:
        endpoint["data_selector"] = entry["selector"]
    if params:
        endpoint["params"] = params
    reads_changes = "incremental" in endpoint or changes.get("since_param") in params
    if reads_changes and "start" not in changes:
        raise RefusedError(
            f"{table['path']} is read from a cursor: `start` has to say where it begins"
        )
    return endpoint


def filled_from(table: dict) -> list[str]:
    """Return the tables that `table` cannot be filled without."""
    link = table.get("link", {})
    return [
        *([table["parent"]["table"]] if "parent" in table else []),
        *(name for name in (link.get("table"), link.get("to")) if name),
        *table.get("embedded_in", {}),
        *([table["deletes"]] if "deletes" in table else []),
        *([table["rows_of"]["table"]] if "rows_of" in table else []),
    ]


def collected(settings: dict) -> dict[str, dict]:
    """Return the tables of `vendor.yaml` that it does not list under `skip`.

    A table that is filled from a skipped table has to be skipped with it. A name such as
    `members.email` there is a column, which `skip_columns` removes.
    """
    skipped = {name for name in settings.get("skip") or [] if "." not in name}
    unknown = skipped - settings["tables"].keys()
    if unknown:
        raise RefusedError(f"`skip` names tables that `tables` does not define: {sorted(unknown)}")
    tables = {name: table for name, table in settings["tables"].items() if name not in skipped}
    for name, table in tables.items():
        missing = sorted(skipped.intersection(filled_from(table)))
        if missing:
            raise RefusedError(
                f"{name} is filled from {missing}, which `skip` lists: skip {name} as well"
            )
        unknown = sorted(set(filled_from(table)) - settings["tables"].keys())
        if unknown:
            raise RefusedError(f"{name} is filled from {unknown}, which `tables` does not define")
    return tables


def add_declared_references(settings: dict, tables: dict[str, dict]) -> int:
    """Add the references that `vendor.yaml` declares and return how many refer to a skipped table.

    A reference from or to a skipped table is left out. The column that holds the id stays.
    """
    without_table = 0
    for declared in settings.get("references", []):
        for named in (declared["table"], declared["referenced_table"]):
            if named not in settings["tables"]:
                raise RefusedError(
                    f"the reference {declared['label']} of {declared['table']} names {named}, "
                    "which `tables` does not define"
                )
        if declared["table"] not in tables:
            continue
        if declared["referenced_table"] not in tables:
            without_table += 1
            continue
        tables[declared["table"]]["x-references"].append({
            key: value for key, value in declared.items() if key != "table"
        })
    return without_table


def skip_columns(settings: dict, tables: dict[str, dict]) -> None:
    """Remove the columns that `skip` names as `table.column`."""
    for name in settings.get("skip") or []:
        table, dot, column = name.partition(".")
        if dot and tables.get(table, {}).get("columns", {}).pop(column, None) is None:
            raise RefusedError(f"`skip` names {name}, which is not collected")


def reference(label: str, column: str, table: str, referenced: str) -> dict:
    return {
        "label": label,
        "columns": [column],
        "referenced_table": table,
        "referenced_columns": [referenced],
    }


def as_rows_of(name: str, table: dict, tables: dict[str, dict]) -> None:
    """Shorten the table `name`, whose items are rows of another table, to what is its own.

    The table keeps the column that names the item, under the name that `rows_of` gives it, and
    the columns that the other table does not have. That column refers to the other table. Where
    the other table is filled from objects inside rows, the items of this list fill it as well.
    """
    rows_of, own = table["rows_of"], tables[name]
    other = tables[rows_of["table"]]
    other_key, column = other["primary_key"], rows_of["column"]
    if other_key not in own["columns"]:
        raise RefusedError(f"{name}: its items have no {other_key}, the key of {rows_of['table']}")
    copied = table.get("from_parent", {})
    columns: dict[str, dict] = {}
    for column_name, declared in own["columns"].items():
        if column_name in copied or column_name not in other["columns"]:
            columns[column_name] = declared
        elif column_name == other_key:
            origin = declared["x-origin"]
            columns[column] = {**declared, "nullable": False, "x-origin": origin}
    own["columns"] = columns
    own["primary_key"] = table.get("key", column)
    own["x-references"] = [
        *(kept for kept in own["x-references"] if set(kept["columns"]) <= columns.keys()),
        reference(
            rows_of.get("label", rows_of["table"].removesuffix("s")),
            column,
            rows_of["table"],
            other_key,
        ),
    ]
    if "x-embedded" in other:
        # A place without a path is the row itself.
        other["x-embedded"].append({"table": name})


def build(
    vendor: Vendor, description: Description, inventory: dict[str, dict]
) -> tuple[dict, dict[str, int]]:
    """Return the source file for `description`, and the counts of what was left out."""
    settings = vendor.settings
    connection, identifier = settings["connection"], settings["description"]["identifier"]
    configured = collected(settings)

    tables: dict[str, dict] = {}
    schemas: dict[str, dict] = {}
    reasons: dict[str, int] = {}

    # Tables that are read from a list.
    for name, table in configured.items():
        if "path" not in table and "python" not in table:
            continue
        if "python" in table and "item" not in table and "added" not in table:
            # A Python function of the vendor's folder yields the items, for another table.
            tables[name] = {
                "name": name,
                "x-fetch-only": True,
                "x-python": table["python"],
                "x-references": [],
            }
            continue
        posted, entry = None, {"changes": "none"}
        if "python" in table:
            # A Python function yields the rows, and `item` names their type.
            pass
        elif table.get("method") == "POST":
            # The inventory holds the `GET` lists. A `POST` list is read from the description.
            posted = description.posted(table["path"])
            entry = {"changes": "none", **({"selector": posted[2]} if posted[2] else {})}
        else:
            # A table with `fetch_only` or `item` takes nothing else from the operation.
            description.read(table["path"])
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
        if "item" in table:
            # The description gives the rows a choice of types, and the table names theirs.
            item_name, schema = table["item"], description.component(table["item"])
        elif "python" in table:
            # The description has no type for the rows, and `added` names all their columns.
            item_name, schema = "", {}
        elif posted:
            item_name, schema = posted[0], posted[1]
        else:
            # A path that is no list returns one object, which is read once per row of a parent.
            read = description.item if table["path"] in inventory else description.single
            item_name, schema = read(table["path"])
        if item_name:
            schemas[name] = schema
        columns, left_out = columns_of(item_name, schema, description)
        named = named_columns(name, item_name, schema, table.get("columns", {}), description)
        taken = sorted(columns.keys() & named.keys())
        if taken:
            raise RefusedError(f"{name}: `columns` names {taken[0]}, which is a column of the item")
        columns |= named
        if "payload" in table:
            # Each row holds its own part under the key that a field names. The parts become
            # one column, in place of a column for each key.
            if "item" not in table:
                raise RefusedError(f"{name}: `payload` needs `item` to name the type of the rows")
            field = table["payload"]["named_by"]
            parts, required = description.named_parts(table["item"], field)
            columns = {
                column: declared
                for column, declared in columns.items()
                if column not in {snake(part) for part in parts}
            }
            columns[table["payload"]["column"]] = {
                "data_type": "json",
                **({"nullable": False} if required else {}),
                "x-origin": f"{item_name}.{{{field}}}",
            }
        for column, declared in table.get("added", {}).items():
            if column in columns:
                raise RefusedError(f"{name}: `added` names {column}, which is a column of the item")
            columns[column] = {**declared, "x-python": True}
        key = table.get("key", identifier)
        for column in key if isinstance(key, list) else [key]:
            if column in columns:
                # A row without its key cannot be written, whatever the description allows.
                declared = columns[column]
                origin = {
                    mark: declared.pop(mark)
                    for mark in ("x-origin", "x-python")
                    if mark in declared
                }
                columns[column] = {**declared, "nullable": False, **origin}
        references = []
        for column, parent_column in table.get("from_parent", {}).items():
            parent = table["parent"]["table"]
            of_parent = tables.get(parent, {}).get("columns")
            if of_parent is None:
                raise RefusedError(
                    f"{name}: `from_parent` copies from {parent}, "
                    f"which has to be a table that `tables` names above {name}"
                )
            if parent_column not in of_parent:
                raise RefusedError(
                    f"{name}: `from_parent` copies {parent_column}, which {parent} lacks"
                )
            if column in columns:
                raise RefusedError(
                    f"{name}: `from_parent` writes {column}, which is a column of the item"
                )
            columns = {
                column: {**of_parent[parent_column], "x-parent": parent_column},
                **columns,
            }
            references.append(reference(parent.removesuffix("s"), column, parent, parent_column))
        tables[name] = {
            "name": name,
            **({"x-origin": item_name} if item_name else {}),
            "primary_key": key,
            **(
                {"x-python": table["python"]}
                if "python" in table
                else {"endpoint": endpoint_of(table, entry, settings)}
            ),
            **({"x-parent-table": table["parent"]["table"]} if "parent" in table else {}),
            **(
                {"include_from_parent": list(table["from_parent"].values())}
                if "from_parent" in table
                else {}
            ),
            "columns": columns,
            "x-references": references,
        }
        for reason in left_out.values():
            reasons[reason] = reasons.get(reason, 0) + 1

    # Tables that are filled from objects inside the rows of the tables above.
    for name, table in configured.items():
        if "item" not in table or "path" in table or "python" in table:
            continue
        columns, _ = columns_of(table["item"], description.component(table["item"]), description)
        key = table.get("key", identifier)
        if not isinstance(key, str):
            raise RefusedError(
                f"{name}: a table of objects inside other rows has a key of one column"
            )
        if key not in columns:
            raise RefusedError(f"{name}: {table['item']} has no {key} to be the key")
        # A row without its key cannot be written, whatever the description allows.
        columns[key] = {**columns[key], "nullable": False, "x-origin": columns[key].pop("x-origin")}
        places = [
            {"table": other, "path": path}
            for other, paths in table.get("embedded_in", {}).items()
            for path in paths
        ]
        for other, schema in schemas.items():
            for property_name in schema.get("properties", {}):
                # The name is one of the schema's own properties.
                found = description.property_of(schema, property_name)
                if found.component not in table.get("embedded", []) or found.deprecated:  # ty: ignore[unresolved-attribute]
                    continue
                places.append({"table": other, "path": property_name})
                if snake(f"{property_name}_id") in tables[other]["columns"]:
                    tables[other]["x-references"].append(
                        reference(snake(property_name), snake(f"{property_name}_id"), name, key)
                    )
        tables[name] = {
            "name": name,
            "x-origin": table["item"],
            "primary_key": key,
            "x-embedded": places,
            "columns": columns,
            "x-references": [],
        }

    # Lists whose items are rows of another table: the members of a team are users.
    for name, table in configured.items():
        if "rows_of" in table:
            as_rows_of(name, table, tables)

    # Tables with one row for every element of an array of another table's rows.
    for name, table in configured.items():
        link = table.get("link")
        if link is None:
            continue
        if link["table"] not in schemas:
            raise RefusedError(
                f"{name}: {link['table']} has no list of its own to read the array from"
            )
        for side in (link["table"], link["to"]):
            if isinstance(tables[side]["primary_key"], list):
                raise RefusedError(
                    f"{name}: {side} has a key of several columns, and a `link` holds one"
                )
        origin = tables[link["table"]]["x-origin"]
        # The left column holds the key of the row that the array is in.
        left = tables[link["table"]]["columns"][tables[link["table"]]["primary_key"]]
        array = description.property_of(schemas[link["table"]], link["array"])
        if array is None:
            raise RefusedError(f"{name}: the rows of {link['table']} have no {link['array']}")
        element = description.element(array.schema)
        # The two references are called after the two tables, unless the link names them.
        labels = link.get("labels", [link["table"].removesuffix("s"), link["to"].removesuffix("s")])
        if "properties" in element:
            # The elements are objects, which name the row they stand for by `by`.
            field = link.get("by", identifier)
            found = description.property_of(element, field)
            if found is None:
                raise RefusedError(f"{name}: the elements of {link['array']} have no {field}")
            right_type = found.data_type
            right_origin = f"{origin}.{link['array']}.{field}"
        else:
            # The array holds the ids themselves.
            if element.get("type") not in settings["description"]["scalars"]:
                raise RefusedError(f"{name}: the elements of {link['array']} have no plain type")
            right_type = settings["description"]["scalars"][element["type"]]
            right_origin = f"{origin}.{link['array']}"
        tables[name] = {
            "name": name,
            "x-origin": origin,
            "primary_key": [link["left"], link["right"]],
            "x-link": {"table": link["table"], "array": link["array"]},
            "columns": {
                link["left"]: {
                    "data_type": left["data_type"],
                    "nullable": False,
                    "x-origin": left["x-origin"],
                },
                link["right"]: {
                    "data_type": right_type,
                    "nullable": False,
                    "x-origin": right_origin,
                },
            },
            "x-references": [
                reference(
                    labels[0], link["left"], link["table"], tables[link["table"]]["primary_key"]
                ),
                reference(labels[1], link["right"], link["to"], tables[link["to"]]["primary_key"]),
            ],
        }

    # A table whose rows can be deleted gets the column that marks a row to delete.
    for name, table in configured.items():
        if "deletes" in table:
            tables[name]["x-deletes"] = table["deletes"]
            marker = settings.get("changes", {}).get("delete_marker")
            if marker is None:
                raise RefusedError(
                    f"{name}: `deletes` needs `changes.delete_marker` to name a column"
                )
            tables[name]["columns"][marker] = {"data_type": "bool", "hard_delete": True}

    without_table = add_declared_references(settings, tables)
    skip_columns(settings, tables)
    resources = []
    for name in configured:
        table = tables[name]
        key = table.get("primary_key", [])
        absent = [
            column
            for column in ([key] if isinstance(key, str) else key)
            if column not in table["columns"]
        ]
        if absent:
            raise RefusedError(f"{name}: its key names {absent}, which the table has no column for")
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
            "base_url": connection["url"],
            **({"headers": connection["headers"]} if "headers" in connection else {}),
            "auth": connection["auth"],
            "paginator": connection["paginator"],
            # The answers after which a request is sent again. dlt has no setting for them, so
            # the fetcher makes the session that does it.
            **({"x-throttled": connection["throttled"]} if "throttled" in connection else {}),
        },
        "x-external-id": settings["external_id"],
        **(
            {
                "resource_defaults": {
                    "endpoint": {"params": {connection["page_size_param"]: connection["page_size"]}}
                }
            }
            if "page_size_param" in connection
            else {}
        ),
        "resources": resources,
    }
    return source, {**reasons, "references to a skipped table": without_table}


def header(vendor: Vendor) -> str:
    """Return the comment line that a source file of the vendor starts with."""
    return (
        f"# Generated by the generate step from vendor.yaml, {description_path(vendor).name} and "
        f"{vendor.inventory_path.name}. Do not edit by hand.\n"
    )


def current(vendor: Vendor, *, live: bool = False, secret_from: str | None = None) -> dict:  # ruff: ignore[unused-function-argument]
    """Return the source file that the step would write now.

    It is generated from the description in the vendor's folder, or with `live` from the one
    that the vendor publishes right now. A vendor's description needs no key.
    """
    if live:
        description = description_of.live(vendor)
        return build(vendor, description, inventory_of.build(vendor, description))[0]
    return build(vendor, pinned(vendor), json.loads(vendor.inventory_path.read_text()))[0]


def changed(vendor: Vendor, change: dict) -> dict:
    """Return the source file for the description in the vendor's folder with `change` laid over it."""
    spec = merged(json.loads(description_path(vendor).read_text()), change)
    description = Description(spec, vendor.settings["description"])
    return build(vendor, description, json.loads(vendor.inventory_path.read_text()))[0]


def main(vendor: Vendor, _arguments: argparse.Namespace) -> None:
    try:
        source, left_out = build(
            vendor, pinned(vendor), json.loads(vendor.inventory_path.read_text())
        )
    except RefusedError as error:
        sys.exit(str(error))
    resources = source["resources"]
    source_file.write_next_version(vendor.folder, source, header(vendor))

    loaded = [table for table in resources if "columns" in table]
    column_count = sum(len(table["columns"]) for table in loaded)
    reference_count = sum(len(table.get("x-references", [])) for table in loaded)
    print(f"{len(loaded)} tables, {column_count} columns, {reference_count} references")
    print("left out:", left_out)
