# /// script
# requires-python = ">=3.14"
# dependencies = ["dlt>=1.30,<2", "graphql-core>=3.2,<4", "pyyaml>=6,<7"]
# ///
"""Generates a vendor's source file from its schema and its inventory.

    uv run generate.py linear

A table is written for every entity type that has its own list with a filter for changed rows
and no `skip` reason. Each table gets an id column and a relation for every reference to another
entity, and a column for every plain field.
"""

import json
import sys

import yaml
from dlt.common.normalizers.naming.snake_case import NamingConvention
from graphql import GraphQLEnumType, GraphQLObjectType, GraphQLScalarType, GraphQLSchema
from vendor import Vendor, needs_arguments, shape

snake = NamingConvention().normalize_identifier


class Indented(yaml.SafeDumper):
    """Writes list items indented below their key."""

    def increase_indent(self, flow: bool = False, indentless: bool = False) -> None:  # ruff: ignore[boolean-type-hint-positional-argument, boolean-default-value-positional-argument, unused-method-argument]
        return super().increase_indent(flow, indentless=False)


def table(
    type_name: str, entry: dict, vendor: Vendor, schema: GraphQLSchema, table_of: dict[str, str]
) -> tuple[dict, dict]:
    """Return the table of `type_name` and a report of what went into it and what was left out."""
    settings = vendor.settings
    fields = schema.type_map[type_name].fields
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

    reference_count = len(columns)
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
                data_type = settings["scalars"].get(named.name)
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

    list_field = schema.query_type.fields[entry["via"]]
    arguments = {
        name: True
        for name, definition in list_field.args.items()
        if name.startswith(settings["true_argument_prefix"])
        and shape(definition.type)[0].name == "Boolean"
    }
    cost = 1 + 1.1 * reference_count + 0.1 * (len(columns) - reference_count)
    fetch = {
        "field": entry["via"],
        "cursor": settings["cursor"],
        "page_size": min(settings["page_size"], int(settings["complexity_limit"] / cost)),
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


def changes_between(previous: dict, source: dict) -> list[tuple[str, str]]:
    """Return what differs between two source files, each as `additive` or `breaking`.

    A change is additive when rows collected under the previous file still fit the new one: a new
    table, a new column that can be null, a new relation, or other fetch settings. Any other
    change is breaking.
    """
    changes: list[tuple[str, str]] = []
    before = {table["name"]: table for table in previous["resources"]}
    after = {table["name"]: table for table in source["resources"]}
    changes += [("additive", f"table {name} added") for name in after.keys() - before.keys()]
    changes += [("breaking", f"table {name} removed") for name in before.keys() - after.keys()]
    for name in sorted(before.keys() & after.keys()):
        old, new = before[name], after[name]
        if old["primary_key"] != new["primary_key"]:
            changes.append(("breaking", f"{name}: primary key changed"))
        for column in sorted(new["columns"].keys() - old["columns"].keys()):
            nullable = new["columns"][column].get("nullable", True)
            kind = "additive" if nullable else "breaking"
            changes.append((kind, f"{name}.{column} added" + ("" if nullable else ", not null")))
        changes += [
            ("breaking", f"{name}.{column} removed")
            for column in sorted(old["columns"].keys() - new["columns"].keys())
        ]
        for column in sorted(old["columns"].keys() & new["columns"].keys()):
            was, now = old["columns"][column], new["columns"][column]
            if was["data_type"] != now["data_type"]:
                changes.append((
                    "breaking",
                    f"{name}.{column}: {was['data_type']} became {now['data_type']}",
                ))
            if was.get("nullable", True) != now.get("nullable", True):
                state = "can now be null" if now.get("nullable", True) else "is now not null"
                changes.append(("breaking", f"{name}.{column} {state}"))
            if was["x-origin"] != now["x-origin"]:
                changes.append(("additive", f"{name}.{column} is now read from {now['x-origin']}"))
        relations_before = {relation["label"]: relation for relation in old.get("x-references", [])}
        relations_after = {relation["label"]: relation for relation in new.get("x-references", [])}
        changes += [
            ("additive", f"{name}: relation {label} added")
            for label in sorted(relations_after.keys() - relations_before.keys())
        ]
        changes += [
            ("breaking", f"{name}: relation {label} removed or changed")
            for label in sorted(relations_before.keys())
            if relations_after.get(label) != relations_before[label]
        ]
        if old["graphql"] != new["graphql"]:
            changes.append(("additive", f"{name}: fetch settings changed"))
    if previous["client"] != source["client"]:
        changes.append(("additive", "client settings changed"))
    return changes


def main() -> None:
    vendor = Vendor.load(sys.argv[1])
    schema = vendor.schema()
    inventory = json.loads(vendor.inventory_path.read_text())
    chosen = {
        name: entry
        for name, entry in inventory.items()
        if entry["access"] == "list" and entry["changes"] == "filter" and "skip" not in entry
    }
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
        "client": {key: settings[key] for key in ("url", "changed_since", "page_size")},
        "resources": tables,
    }
    # A version is never overwritten. When the generated file differs from the newest version,
    # it is written as the next version beside it.
    versions = vendor.source_versions()
    changes: list[tuple[str, str]] = []
    if versions:
        newest = vendor.source_path()
        changes = changes_between(yaml.safe_load(newest.read_text()), source)
        if not changes:
            print(f"{newest.name} is current: nothing written")
            return
        source["x-version"] = versions[-1] + 1
    path = vendor.source_path(source["x-version"])
    header = (
        f"# Generated by generate.py from {vendor.schema_path.name} and "
        f"{vendor.inventory_path.name}. Do not edit by hand.\n"
    )
    body = yaml.dump(source, Dumper=Indented, sort_keys=False, width=1000, default_flow_style=False)
    path.write_text(header + body)

    breaking = [description for kind, description in changes if kind == "breaking"]
    additive = [description for kind, description in changes if kind == "additive"]
    print(f"wrote {path.name}: {len(breaking)} breaking and {len(additive)} additive changes")
    for description in breaking:
        print(f"  breaking  {description}")
    for description in additive:
        print(f"  additive  {description}")
    column_count = sum(len(result["columns"]) for result in tables)
    relation_count = sum(len(result.get("x-references", [])) for result in tables)
    outside_count = sum(len(report["outside"]) for report in reports.values())
    print(f"{len(tables)} tables, {column_count} columns, {relation_count} relations")
    print(f"{outside_count} references to a type with no table")
    reasons: dict[str, int] = {}
    for report in reports.values():
        for reason in report["left_out"].values():
            reasons[reason] = reasons.get(reason, 0) + 1
    print("fields left out:")
    for reason, count in sorted(reasons.items()):
        print(f"  {count:>3}  {reason}")


if __name__ == "__main__":
    main()
