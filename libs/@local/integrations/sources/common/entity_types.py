"""Prints the entity types that a vendor's tables are mapped to, in the form the Graph takes.

The `types` block of `vendor.yaml` defines property types, link types and entity types. It names
every type by its whole address, and says which table and which columns an entity type is read
from. What the step prints leaves the tables and columns out: it is what the Graph is asked to
register. It is stored nowhere, so it cannot fall behind the block. The check on the
definitions checks that the block fits the newest source file.
"""

import argparse
import json
import sys

import yaml

from common.vendor import Vendor

SCHEMA = "https://blockprotocol.org/types/modules/graph/0.3/schema/"
# The entity type that every link type inherits from. The Graph tells a link type by it.
LINK = "https://blockprotocol.org/@blockprotocol/types/entity-type/link/v/1"

BLOCK_PROTOCOL = "https://blockprotocol.org/@blockprotocol/types/data-type/"
HASH = "https://hash.ai/@h/types/data-type/"
# The data types that a new property type can have, by the type of the column it is read from.
FITS = {
    "text": {f"{BLOCK_PROTOCOL}text/v/1", f"{HASH}uri/v/1", f"{HASH}email/v/1"},
    "bool": {f"{BLOCK_PROTOCOL}boolean/v/1"},
    "bigint": {f"{BLOCK_PROTOCOL}number/v/1", f"{HASH}integer/v/1"},
    "double": {f"{BLOCK_PROTOCOL}number/v/1"},
    "timestamp": {f"{HASH}datetime/v/1"},
    "date": {f"{HASH}date/v/1"},
    # A json column is kept whole. The source file does not say whether it holds an object or a
    # list, and only an object fits.
    "json": {f"{BLOCK_PROTOCOL}object/v/1"},
}


def base_of(url: str) -> str:
    """Return the address of a type without its version. An entity keys a property by it."""
    return url.rsplit("v/", 1)[0]


def block_issues(block: dict, spec: dict) -> list[str]:
    """Return where the `types` block does not fit the source file `spec`.

    An entity type is read from a table of the file and has the table's key. A property is read
    from a column of that table, and a new property type has a data type that the column's type
    fits. A link is a reference of the table, to the table of the entity type it links to. A
    link that names a table between the two is two references of that table, one to each.
    """
    tables = {table["name"]: table for table in spec["resources"] if "columns" in table}
    new_properties = block.get("property_types", {})
    entity_types = block["entity_types"]
    issues = []
    for entity_type in entity_types.values():
        title = entity_type["title"]
        table = tables.get(entity_type["table"])
        if table is None:
            issues.append(f"{title}: `{entity_type['table']}` is no table of the source file")
            continue
        key = table["primary_key"]
        if entity_type["key"] != ([key] if isinstance(key, str) else key):
            issues.append(f"{title}: the key of `{table['name']}` is {key}")
        for url, column in entity_type["properties"].items():
            if column not in table["columns"]:
                issues.append(f"{title}: `{column}` is no column of `{table['name']}`")
                continue
            column_type = table["columns"][column]["data_type"]
            if url in new_properties and new_properties[url]["data_type"] not in FITS.get(
                column_type, set()
            ):
                issues.append(
                    f"{title}: `{column}` is {column_type}, which does not fit the data type of "
                    f"{url}"
                )
        for link in entity_type.get("links", []):
            target = entity_types.get(link["to"])
            if target is None:
                issues.append(f"{title}: {link['to']} is no entity type of the block")
                continue
            # The link's rows are those of the entity's table, or of a table between the two.
            if "table" in link:
                ends = [([link["left"]], table["name"]), ([link["right"]], target["table"])]
            else:
                ends = [(link.get("columns", [link.get("column")]), target["table"])]
            holder = tables.get(link.get("table", table["name"]))
            if holder is None:
                issues.append(f"{title}: `{link['table']}` is no table of the source file")
                continue
            issues += [
                f"{title}: `{holder['name']}` has no reference from `{', '.join(columns)}` to "
                f"`{referenced}`"
                for columns, referenced in ends
                if not any(
                    reference["columns"] == columns and reference["referenced_table"] == referenced
                    for reference in holder.get("x-references", [])
                )
            ]
    return issues


def types_of(block: dict) -> dict:
    """Return the types of the block as the Graph takes them.

    The property types come first. Among the entity types the link types come first, because
    an entity type names the link types it can have.
    """
    property_types = [
        {
            "$schema": f"{SCHEMA}property-type",
            "kind": "propertyType",
            "$id": url,
            "title": property_type["title"],
            "description": property_type["description"],
            "oneOf": [{"$ref": property_type["data_type"]}],
        }
        for url, property_type in block.get("property_types", {}).items()
    ]
    link_types = [
        {
            "$schema": f"{SCHEMA}entity-type",
            "kind": "entityType",
            "$id": url,
            "type": "object",
            "title": link_type["title"],
            "description": link_type["description"],
            "allOf": [{"$ref": LINK}],
            "properties": {},
        }
        for url, link_type in block.get("link_types", {}).items()
    ]
    entity_types = []
    for url, entity_type in block["entity_types"].items():
        # Two links of one type, to different entity types, are one entry with both targets.
        targets: dict[str, list[dict]] = {}
        for link in entity_type.get("links", []):
            targets.setdefault(link["type"], []).append({"$ref": link["to"]})
        entity_types.append({
            "$schema": f"{SCHEMA}entity-type",
            "kind": "entityType",
            "$id": url,
            "type": "object",
            "title": entity_type["title"],
            "description": entity_type["description"],
            "properties": {
                base_of(property_type): {"$ref": property_type}
                for property_type in entity_type["properties"]
            },
            # The Graph writes an entity type without links without the key.
            **(
                {
                    "links": {
                        link_type: {"type": "array", "items": {"oneOf": one_of}}
                        for link_type, one_of in targets.items()
                    }
                }
                if targets
                else {}
            ),
        })
    return {"propertyTypes": property_types, "entityTypes": link_types + entity_types}


def rendered(vendor: Vendor) -> str:
    """Return the types of the vendor's block as the text that the step prints."""
    return json.dumps(types_of(vendor.settings["types"]), indent=2) + "\n"


def issues(vendor: Vendor, spec: dict) -> list[str]:
    """Return what is wrong with the vendor's `types` block.

    `spec` is the newest source file. A vendor without the block has no issues.
    """
    if "types" not in vendor.settings:
        return []
    return block_issues(vendor.settings["types"], spec)


def main(arguments: argparse.Namespace) -> None:
    """Print the types of the vendor that `arguments` names, or say what is wrong with its block."""
    vendor = Vendor.load(arguments.vendor)
    if "types" not in vendor.settings:
        sys.exit(f"{arguments.vendor}/vendor.yaml has no `types` block")
    found = issues(vendor, yaml.safe_load(vendor.source_path().read_text()))
    if found:
        sys.exit("\n".join(f"issue     {issue}" for issue in found))
    sys.stdout.write(rendered(vendor))
