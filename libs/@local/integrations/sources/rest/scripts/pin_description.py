# /// script
# requires-python = ">=3.14"
# dependencies = ["pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Downloads a vendor's API description and writes its inventory and the part that is collected.

    uv run pin_description.py github

`inventory.json` gets one entry per list of the description. `description.json` gets the lists
that `vendor.yaml` names as tables, with every schema they refer to.
"""

import json
import sys

from vendor import Vendor


def main() -> None:
    vendor = Vendor.load(sys.argv[1])
    settings = vendor.settings
    description = vendor.live_description()

    previous = (
        json.loads(vendor.inventory_path.read_text()) if vendor.inventory_path.exists() else {}
    )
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
    vendor.inventory_path.write_text(json.dumps(inventory, indent=2) + "\n")

    kept = description.kept_for(vendor.table_paths(), vendor.table_components())
    vendor.description_path.write_text(json.dumps(kept, indent=2) + "\n")

    counts: dict[str, int] = {}
    for entry in inventory.values():
        key = f"changes by {entry['changes']}"
        counts[key] = counts.get(key, 0) + 1
    print(f"description {description.spec['info']['version']}: {len(inventory)} lists")
    for key, count in sorted(counts.items()):
        print(f"  {count:>3}  {key}")
    schemas = len(kept["components"].get("schemas", {}))
    print(f"{vendor.description_path.name}: {len(kept['paths'])} lists, {schemas} schemas")
    if previous:
        print("new since the last inventory:", sorted(set(inventory) - set(previous)) or "none")
        print("gone since the last inventory:", sorted(set(previous) - set(inventory)) or "none")


if __name__ == "__main__":
    main()
