# /// script
# requires-python = ">=3.14"
# dependencies = [
#     "dlt[duckdb]>=1.30,<2",
#     "graphql-core>=3.2,<4",
#     "pyyaml>=6,<7",
#     "requests>=2.32,<3",
# ]
# ///
"""The steps that make a vendor's source file and collect with it.

    uv run sources.py pin github
    uv run sources.py inventory github
    uv run sources.py generate github
    uv run sources.py check github
    uv run sources.py check
    uv run sources.py run github --secret-from GITHUB_TOKEN --set owner=hashintel --set repo=hash

`pin`, `inventory` and `generate` are done by the code for the vendor's kind of API, which
`vendor.yaml` names. `check` generates again and compares, for every kind. `run` reads the source
file and not `vendor.yaml`.
"""

import argparse
import importlib
from pathlib import Path

from common import check, run
from common.vendor import Vendor

SECRET = {"metavar": "VARIABLE", "help": "the environment variable that holds a key or token"}
VERSION = {"type": int, "help": "the version of the source file; the newest when omitted"}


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

    check = steps.add_parser("check", help="check a source file against the description")
    check.add_argument("vendor", nargs="?", help="the vendor to check; every vendor when omitted")
    check.add_argument(
        "--live", action="store_true", help="check against what the vendor publishes now"
    )
    check.add_argument("--version", **VERSION)
    check.add_argument("--secret-from", **SECRET)

    collect = steps.add_parser("run", help="collect twice into a local file and check the data")
    collect.add_argument("vendor")
    collect.add_argument("--secret-from", required=True, **SECRET)
    collect.add_argument(
        "--set",
        action="append",
        default=[],
        metavar="NAME=VALUE",
        dest="values",
        help="a value of the tenant that fills a placeholder of the paths",
    )
    collect.add_argument("--since", help="where the first collection starts, as a timestamp")
    collect.add_argument("--tables", help="comma-separated table names; all tables when omitted")
    collect.add_argument("--data-dir", type=Path, help="keep the collected data in this folder")
    collect.add_argument("--version", **VERSION)
    arguments = parser.parse_args()
    if arguments.step == "check" and arguments.version and not arguments.vendor:
        parser.error("--version needs the name of a vendor")
    return arguments


def main() -> None:
    arguments = arguments_of()
    if arguments.step == "run":
        run.main(arguments)
        return
    if arguments.step == "check":
        check.main(arguments)
        return
    vendor = Vendor.load(arguments.vendor)
    importlib.import_module(f"kinds.{vendor.kind}.{arguments.step}").main(vendor, arguments)


if __name__ == "__main__":
    main()
