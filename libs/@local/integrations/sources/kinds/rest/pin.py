"""Downloads a vendor's API description and keeps the part that the tables of `vendor.yaml` need.

The whole description is written to the vendor's folder for the inventory step. Git does not
keep it: GitHub's is 14 MB. `description.json` gets the lists that `vendor.yaml` names as tables,
with every schema they refer to. With `--cached` nothing is downloaded and `description.json` is
cut from the whole description that is in the folder, so that a table can be added without the
description changing.
"""

import argparse
import json

from common.vendor import Vendor

from kinds.rest.description import (
    description_path,
    live,
    table_components,
    table_paths,
    whole,
    whole_path,
)


def main(vendor: Vendor, arguments: argparse.Namespace) -> None:
    if arguments.cached:
        description = whole(vendor)
    else:
        description = live(vendor)
        whole_path(vendor).write_text(json.dumps(description.spec) + "\n")
    kept = description.kept_for(table_paths(vendor), table_components(vendor))
    path = description_path(vendor)
    path.write_text(json.dumps(kept, indent=2) + "\n")
    schemas = len(kept["components"].get("schemas", {}))
    print(f"description {description.spec['info']['version']}")
    print(f"{path.name}: {len(kept['paths'])} lists, {schemas} schemas")
