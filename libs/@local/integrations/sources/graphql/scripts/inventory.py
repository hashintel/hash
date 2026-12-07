# /// script
# requires-python = ">=3.14"
# dependencies = ["graphql-core>=3.2,<4", "pyyaml>=6,<7"]
# ///
"""Writes a vendor's inventory: every entity type of its schema and how the type is reached.

    uv run inventory.py linear

The script writes `access`, `via` and `changes` of each entry. A `skip` reason that a person
wrote into an existing inventory is kept.
"""

import json
import sys

from graphql import GraphQLField, GraphQLInterfaceType, GraphQLObjectType, get_named_type
from vendor import Vendor, entity_types, is_connection, needs_arguments, shape

# The ways to reach a type, best first.
RANK = {"list": 0, "shared": 1, "single": 2, "parent": 3}


def changes_of(field: GraphQLField, settings: dict) -> str:
    """Return whether a list can be asked for changed rows, sorted by change time, or neither."""
    filter_argument = field.args.get(settings["filter_argument"])
    if filter_argument is not None:
        filter_fields = getattr(get_named_type(filter_argument.type), "fields", {})
        if settings["cursor"] in filter_fields:
            return "filter"
    return "sort" if settings["sort_argument"] in field.args else "none"


def main() -> None:
    vendor = Vendor.load(sys.argv[1])
    schema = vendor.schema()
    entities = entity_types(schema)
    found: dict[str, dict[str, str]] = {}

    def offer(type_name: str, entry: dict[str, str]) -> None:
        if type_name not in entities:
            return
        current = found.get(type_name)
        order = (RANK[entry["access"]], entry["changes"] != "filter")
        if current is None or order < (RANK[current["access"]], current["changes"] != "filter"):
            found[type_name] = entry

    for name, field in schema.query_type.fields.items():
        if field.deprecation_reason or needs_arguments(field):
            continue
        named, _, is_list = shape(field.type)
        if is_connection(named):
            item = get_named_type(named.fields["nodes"].type)
            entry = {"via": name, "changes": changes_of(field, vendor.settings)}
            if isinstance(item, GraphQLInterfaceType):
                for implementation in schema.get_implementations(item).objects:
                    offer(implementation.name, {"access": "shared", **entry})
            else:
                offer(item.name, {"access": "list", **entry})
        elif isinstance(named, GraphQLObjectType):
            access = "list" if is_list else "single"
            offer(named.name, {"access": access, "via": name, "changes": "none"})

    for parent in entities:
        for name, field in schema.type_map[parent].fields.items():
            if field.deprecation_reason:
                continue
            named = get_named_type(field.type)
            if is_connection(named):
                named = get_named_type(named.fields["nodes"].type)
            if named.name != parent:
                offer(
                    named.name, {"access": "parent", "via": f"{parent}.{name}", "changes": "none"}
                )

    previous = (
        json.loads(vendor.inventory_path.read_text()) if vendor.inventory_path.exists() else {}
    )
    inventory = {}
    for type_name in entities:
        entry = dict(found.get(type_name, {"access": "none", "via": "", "changes": "none"}))
        if "skip" in previous.get(type_name, {}):
            entry["skip"] = previous[type_name]["skip"]
        inventory[type_name] = entry
    vendor.inventory_path.write_text(json.dumps(inventory, indent=2) + "\n")

    counts: dict[str, int] = {}
    for entry in inventory.values():
        key = entry["access"] + (
            f", changes by {entry['changes']}" if entry["access"] == "list" else ""
        )
        counts[key] = counts.get(key, 0) + 1
    print(f"{len(inventory)} entity types")
    for key, count in sorted(counts.items()):
        print(f"  {count:>3}  {key}")
    if previous:
        print("new since the last inventory:", sorted(set(inventory) - set(previous)) or "none")
        print("gone since the last inventory:", sorted(set(previous) - set(inventory)) or "none")


if __name__ == "__main__":
    main()
