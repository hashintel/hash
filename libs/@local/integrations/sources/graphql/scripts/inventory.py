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

from graphql import (
    GraphQLField,
    GraphQLNamedType,
    GraphQLObjectType,
    GraphQLSchema,
    get_named_type,
    is_abstract_type,
)
from vendor import Vendor, entity_types, is_connection, needs_arguments, shape

# The ways to reach a type, best first.
RANK = {"list": 0, "scope": 1, "shared": 2, "single": 3, "parent": 4, "id": 5}
CHANGES_RANK = {"filter": 0, "sort": 1, "none": 2}


def changes_of(field: GraphQLField, settings: dict) -> str:
    """Return whether a list can be asked for changed rows, sorted by change time, or neither."""
    filter_argument = field.args.get(settings["filter_argument"])
    if filter_argument is not None:
        filter_fields = getattr(get_named_type(filter_argument.type), "fields", {})
        if settings.get("filter_field", settings["cursor"]) in filter_fields:
            return "filter"
    sort_argument = field.args.get(settings["sort_argument"])
    if sort_argument is None:
        return "none"
    if "sort_value" not in settings:
        return "sort"
    sort_field = getattr(get_named_type(sort_argument.type), "fields", {}).get("field")
    values = getattr(get_named_type(sort_field.type), "values", {}) if sort_field else {}
    return "sort" if settings["sort_value"] in values else "none"


def item_types(schema: GraphQLSchema, item: GraphQLNamedType) -> tuple[list[str], bool]:
    """Return the object types a list can hold, and whether the list is declared with one type."""
    if is_abstract_type(item):
        return [possible.name for possible in schema.get_possible_types(item)], False
    return [item.name], True


def main() -> None:
    vendor = Vendor.load(sys.argv[1])
    settings = vendor.settings
    schema = vendor.schema()
    entities = entity_types(schema)
    found: dict[str, dict[str, str]] = {}
    order_of: dict[str, tuple[int, ...]] = {}

    def offer(type_name: str, entry: dict[str, str], tie: tuple[int, ...] = ()) -> None:
        """Keep `entry` for `type_name` when it is a better way to reach the type."""
        if type_name not in entities:
            return
        order = (RANK[entry["access"]], CHANGES_RANK[entry["changes"]], *tie)
        if type_name not in found or order < order_of[type_name]:
            found[type_name] = entry
            order_of[type_name] = order

    def offer_lists(owner: GraphQLObjectType, prefix: str, access: str) -> None:
        """Offer every type that a paged list of `owner` holds."""
        for name, field in owner.fields.items():
            named = get_named_type(field.type)
            if field.deprecation_reason or needs_arguments(field) or not is_connection(named):
                continue
            names, one_type = item_types(schema, get_named_type(named.fields["nodes"].type))
            entry = {"via": prefix + name, "changes": changes_of(field, settings)}
            for type_name in names:
                offer(type_name, {"access": access if one_type else "shared", **entry})

    offer_lists(schema.query_type, "", "list")
    for name, field in schema.query_type.fields.items():
        named, _, is_list = shape(field.type)
        usable = not field.deprecation_reason and not needs_arguments(field)
        if usable and isinstance(named, GraphQLObjectType) and not is_connection(named):
            access = "list" if is_list else "single"
            offer(named.name, {"access": access, "via": name, "changes": "none"})

    # A scope is entered with arguments that name one object of the tenant, such as a repository.
    for scope in settings.get("scopes", []):
        scope_type = get_named_type(schema.query_type.fields[scope].type)
        offer(scope_type.name, {"access": "scope", "via": scope, "changes": "none"})
        offer_lists(scope_type, f"{scope}.", "scope")

    # A parent that is itself listed comes before one that is only reached through a parent, and
    # a paged list of children before a single field.
    listed = {name: RANK[entry["access"]] for name, entry in found.items()}
    for parent in entities:
        for name, field in schema.type_map[parent].fields.items():
            if field.deprecation_reason:
                continue
            named = get_named_type(field.type)
            paged = is_connection(named)
            if paged:
                named = get_named_type(named.fields["nodes"].type)
            tie = (listed.get(parent, RANK["parent"]), 0 if paged else 1)
            for type_name in item_types(schema, named)[0]:
                if type_name != parent:
                    entry = {"access": "parent", "via": f"{parent}.{name}", "changes": "none"}
                    offer(type_name, entry, tie)

    # Some schemas return any entity for its id.
    by_id = schema.query_type.fields.get("node")
    if by_id is not None and "id" in by_id.args:
        for type_name in entities:
            offer(type_name, {"access": "id", "via": "node", "changes": "none"})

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
        listed = entry["access"] in {"list", "scope"}
        key = entry["access"] + (f", changes by {entry['changes']}" if listed else "")
        counts[key] = counts.get(key, 0) + 1
    print(f"{len(inventory)} entity types")
    for key, count in sorted(counts.items()):
        print(f"  {count:>3}  {key}")
    if previous:
        print("new since the last inventory:", sorted(set(inventory) - set(previous)) or "none")
        print("gone since the last inventory:", sorted(set(previous) - set(inventory)) or "none")


if __name__ == "__main__":
    main()
