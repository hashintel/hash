"""Downloads a vendor's schema from its live endpoint and writes it to the vendor's folder."""

import argparse

from common.vendor import Vendor
from graphql import print_schema

from kinds.graphql.schema import live_schema, schema_path


def main(vendor: Vendor, arguments: argparse.Namespace) -> None:
    schema = live_schema(vendor, arguments.secret_from)
    path = schema_path(vendor)
    path.write_text(print_schema(schema) + "\n")
    types = [name for name in schema.type_map if not name.startswith("__")]
    print(f"{path.name}: {len(types)} types")
