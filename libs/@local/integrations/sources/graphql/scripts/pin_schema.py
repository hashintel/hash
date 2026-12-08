# /// script
# requires-python = ">=3.14"
# dependencies = ["dlt>=1.30,<2", "graphql-core>=3.2,<4", "pyyaml>=6,<7", "requests>=2.32,<3"]
# ///
"""Downloads a vendor's schema from its live endpoint and writes it to the vendor's folder.

uv run pin_schema.py linear
"""

import sys

from graphql import print_schema
from live import live_schema
from vendor import Vendor


def main() -> None:
    vendor = Vendor.load(sys.argv[1])
    schema = live_schema(vendor)
    vendor.schema_path.write_text(print_schema(schema) + "\n")
    types = [name for name in schema.type_map if not name.startswith("__")]
    print(f"{vendor.schema_path.name}: {len(types)} types")


if __name__ == "__main__":
    main()
