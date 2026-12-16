"""The steps that make a vendor's source file.

    uv run sources.py pin github
    uv run sources.py inventory github
    uv run sources.py generate github
    uv run sources.py tables

`pin`, `inventory` and `generate` are done by the code for the vendor's kind of API, which
`vendor.yaml` names.
"""

import argparse
import importlib
from typing import Any

from common import tables
from common.vendor import Vendor

SECRET: dict[str, Any] = {
    "metavar": "VARIABLE",
    "help": "the environment variable that holds a key or token",
}


def arguments_of() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    steps = parser.add_subparsers(dest="step", required=True)

    pin = steps.add_parser("pin", help="download the vendor's API description")
    pin.add_argument("vendor")
    pin.add_argument("--secret-from", **SECRET)
    pin.add_argument(
        "--cached",
        action="store_true",
        help="cut the pinned part from the description that was downloaded last",
    )

    inventory = steps.add_parser("inventory", help="list everything the description offers")
    inventory.add_argument("vendor")

    generate = steps.add_parser("generate", help="write the next version of the source file")
    generate.add_argument("vendor")

    page = steps.add_parser("tables", help="write the page of the tables a source file declares")
    page.add_argument("vendor", nargs="?", help="the vendor; every vendor when omitted")
    return parser.parse_args()


def main() -> None:
    arguments = arguments_of()
    if arguments.step == "tables":
        tables.main(arguments)
        return
    vendor = Vendor.load(arguments.vendor)
    importlib.import_module(f"kinds.{vendor.kind}.{arguments.step}").main(vendor, arguments)


if __name__ == "__main__":
    main()
