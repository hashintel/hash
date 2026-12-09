# /// script
# requires-python = ">=3.14"
# dependencies = [
#     "dlt[duckdb]>=1.30,<2",
#     "graphql-core>=3.2,<4",
#     "jsonschema>=4,<5",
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
    uv run sources.py tables
    uv run sources.py tree github
    uv run sources.py run github --secret-from GITHUB_TOKEN --set owner=hashintel --set repo=hash
    uv run sources.py compare

`pin`, `inventory` and `generate` are done by the code for the vendor's kind of API, which
`vendor.yaml` names. `check` generates again and compares, for every kind. `run` reads the source
file and not `vendor.yaml`.
"""

import argparse
import importlib
from pathlib import Path

import yaml
from common import check, compare, run, selection, source_file, tables
from common.vendor import VENDORS, Vendor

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

    page = steps.add_parser("tables", help="write the page of the tables a source file declares")
    page.add_argument("vendor", nargs="?", help="the vendor; every vendor when omitted")

    tree = steps.add_parser("tree", help="print what can be selected of a source file")
    tree.add_argument("vendor")
    tree.add_argument("--version", **VERSION)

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
    collect.add_argument("--select", help="comma-separated paths to store, such as issues/users")
    collect.add_argument("--selection", type=Path, help="a selection file; see the tree step")
    collect.add_argument("--data-dir", type=Path, help="keep the collected data in this folder")
    collect.add_argument("--version", **VERSION)

    compared = steps.add_parser(
        "compare", help="compare what each node collects alone with the whole collection"
    )
    compared.add_argument(
        "vendor", nargs="?", help="the vendor to compare; every vendor when omitted"
    )
    compared.add_argument(
        "--rows", type=int, default=10, help="how many rows of every list are collected"
    )
    compared.add_argument("--version", **VERSION)
    arguments = parser.parse_args()
    if arguments.step in {"check", "compare"} and arguments.version and not arguments.vendor:
        parser.error("--version needs the name of a vendor")
    return arguments


def print_tree(arguments: argparse.Namespace) -> None:
    """Print the nodes of a source file that a selection can tick, each by its path."""
    path = source_file.source_path(VENDORS / arguments.vendor, arguments.version)
    notes = {
        selection.How.LIST: "",
        selection.How.PER: "per row of the table above",
        selection.How.INSIDE: "inside the rows of the table above",
    }
    for node in selection.nodes(yaml.safe_load(path.read_text())):
        indent = "  " * len(node.above)
        note = notes[node.how] if node.stored else "a list only, not a table"
        print(f"{indent}{node.path:<{52 - len(indent)}}{note}")


def main() -> None:
    arguments = arguments_of()
    if arguments.step == "run":
        run.main(arguments)
        return
    if arguments.step == "check":
        check.main(arguments)
        return
    if arguments.step == "compare":
        compare.main(arguments)
        return
    if arguments.step == "tree":
        print_tree(arguments)
        return
    if arguments.step == "tables":
        tables.main(arguments)
        return
    vendor = Vendor.load(arguments.vendor)
    importlib.import_module(f"kinds.{vendor.kind}.{arguments.step}").main(vendor, arguments)


if __name__ == "__main__":
    main()
