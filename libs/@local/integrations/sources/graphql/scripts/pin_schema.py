# /// script
# requires-python = ">=3.14"
# dependencies = ["dlt>=1.30,<2", "graphql-core>=3.2,<4", "pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Downloads a vendor's schema from its live endpoint and writes it to the vendor's folder.

uv run pin_schema.py linear
"""

import argparse

from graphql import print_schema
from live import live_schema
from vendor import Vendor


def main() -> None:
    parser = argparse.ArgumentParser(description="Downloads a vendor's schema.")
    parser.add_argument("vendor")
    parser.add_argument(
        "--secret-from", metavar="VARIABLE", help="the environment variable that holds a key"
    )
    arguments = parser.parse_args()
    vendor = Vendor.load(arguments.vendor)
    schema = live_schema(vendor, arguments.secret_from)
    vendor.schema_path.write_text(print_schema(schema) + "\n")
    types = [name for name in schema.type_map if not name.startswith("__")]
    print(f"{vendor.schema_path.name}: {len(types)} types")


if __name__ == "__main__":
    main()
