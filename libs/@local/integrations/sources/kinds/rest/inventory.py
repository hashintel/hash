"""Writes a vendor's inventory: every list of its API description.

An entry is named by the path of its list. `item` names the schema of the list's items, and
`changes` says whether the list can be asked for changed rows.
"""

import argparse
import json

from common.vendor import Vendor

from kinds.rest.description import Description, pinned, whole


def build(vendor: Vendor, description: Description) -> dict[str, dict[str, str]]:
    """Return the inventory of `description`: one entry per list."""
    settings = vendor.settings.get("changes", {})
    inventory = {}
    for path, parameters, items, selector in description.lists():
        sort_values = (
            parameters.get(settings.get("sort_param"), {}).get("schema", {}).get("enum", [])
        )
        if settings.get("since_param") in parameters:
            changes = "since"
        elif settings.get("sort_value") in sort_values:
            changes = "sort"
        else:
            changes = "none"
        entry = {"item": items.get("$ref", "").split("/")[-1], "changes": changes}
        if selector:
            entry["selector"] = selector
        inventory[path] = entry
    return inventory


def current(vendor: Vendor) -> tuple[dict[str, dict[str, str]], bool]:
    """Return the entries that the step would write now, and whether they are the whole inventory.

    The vendor's folder keeps the part of the description that its tables need, so these are
    the entries of those lists and not the whole inventory.
    """
    return build(vendor, pinned(vendor)), False


def main(vendor: Vendor, _arguments: argparse.Namespace) -> None:
    description = whole(vendor)
    previous = (
        json.loads(vendor.inventory_path.read_text()) if vendor.inventory_path.exists() else {}
    )
    inventory = build(vendor, description)
    vendor.inventory_path.write_text(json.dumps(inventory, indent=2) + "\n")

    counts: dict[str, int] = {}
    for entry in inventory.values():
        key = f"changes by {entry['changes']}"
        counts[key] = counts.get(key, 0) + 1
    print(f"description {description.spec['info']['version']}: {len(inventory)} lists")
    for key, count in sorted(counts.items()):
        print(f"  {count:>3}  {key}")
    if previous:
        print("new since the last inventory:", sorted(set(inventory) - set(previous)) or "none")
        print("gone since the last inventory:", sorted(set(previous) - set(inventory)) or "none")
