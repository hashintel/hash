"""Generates a vendor's source file from its schema and its inventory.

A table is written for every entity type that has its own list with a filter for changed rows,
unless `vendor.yaml` names the table under `skip`. Each table gets an id column for every field that
refers to another entity, a reference where that entity has a table, and a column for every
plain field, without the columns that `skip` names.
"""

import argparse
import json
import sys

from common import source_file
from common.vendor import RefusedError, Vendor
from dlt.common.normalizers.naming.snake_case import NamingConvention
from graphql import GraphQLEnumType, GraphQLObjectType, GraphQLScalarType, GraphQLSchema

from kinds.graphql import inventory as inventory_of
from kinds.graphql.schema import (
    fields_of,
    live_schema,
    needs_arguments,
    pinned_schema,
    schema_path,
    shape,
)

snake = NamingConvention().normalize_identifier


def table(
    type_name: str, entry: dict, vendor: Vendor, schema: GraphQLSchema, table_of: dict[str, str]
) -> tuple[dict, dict]:
    """Return the table of `type_name` and a report of what went into it and what was left out."""
    settings = vendor.settings
    connection = settings["connection"]
    fields = fields_of(schema.type_map[type_name])
    columns: dict[str, dict] = {}
    references, outside, left_out = [], [], {}

    def column(data_type: str, required: bool, origin: str) -> dict:  # ruff: ignore[boolean-type-hint-positional-argument]
        return {
            "data_type": data_type,
            **({"nullable": False} if required else {}),
            "x-origin": origin,
        }

    # References come first: where a type has both `issue` and a plain `issueId`, the column is
    # read from the reference, which states what it points at.
    for name, field in fields.items():
        named, required, is_list = shape(field.type)
        is_reference = isinstance(named, GraphQLObjectType) and "id" in named.fields and not is_list
        if field.deprecation_reason or needs_arguments(field) or not is_reference:
            continue
        column_name = snake(name + "Id")
        columns[column_name] = column("text", required, f"{type_name}.{name}.id")
        if named.name in table_of:
            references.append({
                "label": snake(name),
                "columns": [column_name],
                "referenced_table": table_of[named.name],
                "referenced_columns": ["id"],
            })
        else:
            outside.append(f"{name} -> {named.name}")

    reference_columns = set(columns)
    for name, field in fields.items():
        named, required, is_list = shape(field.type)
        if field.deprecation_reason:
            left_out[name] = "deprecated"
        elif needs_arguments(field):
            left_out[name] = "needs arguments"
        elif isinstance(named, (GraphQLScalarType, GraphQLEnumType)):
            if is_list:
                data_type = "json"
            elif isinstance(named, GraphQLEnumType):
                data_type = "text"
            else:
                data_type = settings["description"]["scalars"].get(named.name)
            if data_type is None:
                left_out[name] = f"scalar {named.name} has no type in vendor.yaml"
            elif snake(name) in columns:
                left_out[name] = "same column as a reference"
            else:
                columns[snake(name)] = column(data_type, required, f"{type_name}.{name}")
        elif named.name.endswith("Connection"):
            left_out[name] = "list of children"
        elif snake(name + "Id") not in columns:
            left_out[name] = "object without an id, or a list of objects"

    table_name = table_of[type_name]
    skipped = {
        column_name
        for skipped_table, dot, column_name in (
            name.partition(".") for name in settings.get("skip") or []
        )
        if dot and skipped_table == table_name
    }
    if unknown := skipped - columns.keys():
        raise RefusedError(f"`skip` names columns that {table_name} lacks: {sorted(unknown)}")
    if needed := skipped & {"id", snake(settings["changes"]["cursor"])}:
        raise RefusedError(f"{table_name} cannot be collected without {sorted(needed)}")
    for column_name in skipped:
        del columns[column_name]
        left_out[column_name] = "skipped"
    references = [held for held in references if held["columns"][0] not in skipped]
    reference_count = len(reference_columns - skipped)

    list_field = fields_of(schema.query_type)[entry["via"]]
    arguments = {
        name: True
        for name, definition in list_field.args.items()
        if name.startswith(connection["true_argument_prefix"])
        and shape(definition.type)[0].name == "Boolean"
    }
    changes = settings["changes"]
    if "sort_value" in changes:
        sort = list_field.args.get(changes["sort_argument"])
        if sort is None or changes["sort_value"] not in getattr(shape(sort.type)[0], "values", {}):
            raise RefusedError(
                f"{table_of[type_name]} does not take "
                f"`{changes['sort_argument']}: {changes['sort_value']}`: "
                "skip the table, or leave out `sort_value`"
            )
        arguments[changes["sort_argument"]] = changes["sort_value"]
    # What the vendor charges for one row of a query: a part for the row, one for each reference
    # and one for each plain field.
    costs = connection["complexity_cost"]
    cost = (
        costs["row"]
        + costs["reference"] * reference_count
        + costs["field"] * (len(columns) - reference_count)
    )
    fetch = {
        "field": entry["via"],
        "cursor": changes["cursor"],
        "page_size": min(connection["page_size"], int(connection["complexity_limit"] / cost)),
        **({"arguments": arguments} if arguments else {}),
    }
    result = {
        "name": table_of[type_name],
        "x-origin": type_name,
        "primary_key": "id",
        "graphql": fetch,
        "columns": columns,
        **({"x-references": references} if references else {}),
    }
    return result, {"outside": outside, "left_out": left_out}


def collected(vendor: Vendor, inventory: dict[str, dict]) -> dict[str, dict]:
    """Return the inventory entries of the types that get a table.

    A type gets a table when it has its own list with a filter for changed rows, unless
    `vendor.yaml` names its table under `skip`. A name such as `users.email` there is a column
    of a table that is collected.
    """
    offered = {
        name: entry
        for name, entry in inventory.items()
        if entry["access"] == "list" and entry["changes"] == "filter"
    }
    names = set(vendor.settings.get("skip") or [])
    skipped = {name for name in names if "." not in name}
    tables = {snake(entry["via"]) for entry in offered.values()}
    if unknown := skipped - tables:
        raise RefusedError(f"`skip` names tables that the schema does not offer: {sorted(unknown)}")
    if outside := {name for name in names - skipped if name.split(".")[0] not in tables - skipped}:
        raise RefusedError(f"`skip` names columns of tables not collected: {sorted(outside)}")
    return {name: entry for name, entry in offered.items() if snake(entry["via"]) not in skipped}


def build(
    vendor: Vendor, schema: GraphQLSchema, inventory: dict[str, dict]
) -> tuple[dict, dict[str, dict]]:
    """Return the source file for `schema`, and a report per table of what was left out."""
    chosen = collected(vendor, inventory)
    table_of = {name: snake(entry["via"]) for name, entry in chosen.items()}

    tables, reports = [], {}
    for type_name, entry in chosen.items():
        result, report = table(type_name, entry, vendor, schema, table_of)
        tables.append(result)
        reports[result["name"]] = report

    settings = vendor.settings
    source = {
        "name": settings["name"],
        "x-version": 1,
        "x-api": "graphql",
        "x-generated-from": source_file.digests([
            vendor.folder / "vendor.yaml",
            schema_path(vendor),
            vendor.inventory_path,
        ]),
        "client": {
            "url": settings["connection"]["url"],
            "auth": settings["connection"]["auth"],
            "changed_since": settings["changes"]["changed_since"],
            "page_size": settings["connection"]["page_size"],
        },
        "x-external-id": settings["external_id"],
        "resources": tables,
    }
    return source, reports


def header(vendor: Vendor) -> str:
    """Return the comment line that a source file of the vendor starts with."""
    return (
        f"# Generated by the generate step from vendor.yaml, {schema_path(vendor).name} and "
        f"{vendor.inventory_path.name}. Do not edit by hand.\n"
    )


def current(vendor: Vendor, *, live: bool = False, secret_from: str | None = None) -> dict:
    """Return the source file that the step would write now.

    It is generated from the schema in the vendor's folder, or with `live` from the schema that
    the vendor's endpoint describes itself with right now.
    """
    if live:
        schema = live_schema(vendor, secret_from)
        return build(vendor, schema, inventory_of.build(vendor, schema))[0]
    return build(vendor, pinned_schema(vendor), json.loads(vendor.inventory_path.read_text()))[0]


def main(vendor: Vendor, _arguments: argparse.Namespace) -> None:
    try:
        source, reports = build(
            vendor, pinned_schema(vendor), json.loads(vendor.inventory_path.read_text())
        )
    except RefusedError as error:
        sys.exit(str(error))
    tables = source["resources"]
    source_file.write_next_version(vendor.folder, source, header(vendor))

    column_count = sum(len(result["columns"]) for result in tables)
    reference_count = sum(len(result.get("x-references", [])) for result in tables)
    outside_count = sum(len(report["outside"]) for report in reports.values())
    print(f"{len(tables)} tables, {column_count} columns, {reference_count} references")
    print(f"{outside_count} references to a type with no table")
    reasons: dict[str, int] = {}
    for report in reports.values():
        for reason in report["left_out"].values():
            reasons[reason] = reasons.get(reason, 0) + 1
    print("fields left out:")
    for reason, count in sorted(reasons.items()):
        print(f"  {count:>3}  {reason}")
