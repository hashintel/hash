"""The steps that make a vendor's source file and collect with it.

    uv run sources.py pin github
    uv run sources.py inventory github
    uv run sources.py generate github
    uv run sources.py check github
    uv run sources.py check
    uv run sources.py tables
    uv run sources.py types linear
    uv run sources.py dbt linear --to /path/to/an/empty/folder
    uv run sources.py tree github
    uv run sources.py run github --secret-from GITHUB_TOKEN --set owner=hashintel --set repo=hash
    uv run sources.py collect --secret-from GITHUB_TOKEN --set owner=hashintel --set repo=hash
    uv run sources.py compare
    uv run sources.py cases
    uv run sources.py test

`pin`, `inventory` and `generate` are done by the code for the vendor's kind of API, which
`vendor.yaml` names. `check` generates again and compares, for every kind. `run` and
`collect` read the source file and not `vendor.yaml`. `collect` is started by a stage of a run,
which names the vendor.
"""

import argparse
import importlib
import sys
from pathlib import Path
from typing import Any

import yaml
from common import (
    cases,
    check,
    collect,
    compare,
    dbt,
    entity_types,
    run,
    selection,
    source_file,
    tables,
)
from common.vendor import Vendor, folder_of

SECRET: dict[str, Any] = {
    "metavar": "VARIABLE",
    "help": "the environment variable that holds a key or token",
}
VERSION: dict[str, Any] = {
    "type": int,
    "help": "the version of the source file; the newest when omitted",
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

    check = steps.add_parser("check", help="check a source file against the description")
    check.add_argument("vendor", nargs="?", help="the vendor to check; every vendor when omitted")
    check.add_argument(
        "--live", action="store_true", help="check against what the vendor publishes now"
    )
    check.add_argument("--version", **VERSION)
    check.add_argument("--secret-from", **SECRET)

    page = steps.add_parser("tables", help="write the page of the tables a source file declares")
    page.add_argument("vendor", nargs="?", help="the vendor; every vendor when omitted")

    types = steps.add_parser(
        "types", help="print the entity types of a vendor's `types` block, as the Graph takes them"
    )
    types.add_argument("vendor")

    project = steps.add_parser(
        "dbt", help="write the dbt project that makes a vendor's entities from its tables"
    )
    project.add_argument("vendor")
    project.add_argument("--to", type=Path, required=True, help="an empty folder to write into")

    tree = steps.add_parser("tree", help="print what can be selected of a source file")
    tree.add_argument("vendor")
    tree.add_argument("--version", **VERSION)

    tenant = argparse.ArgumentParser(add_help=False)
    tenant.add_argument("--secret-from", required=True, **SECRET)
    tenant.add_argument(
        "--set",
        action="append",
        default=[],
        metavar="NAME=VALUE",
        dest="values",
        help="a value of the tenant that fills a placeholder of the paths",
    )
    tenant.add_argument("--since", help="where the first collection starts, as a timestamp")
    tenant.add_argument("--select", help="comma-separated paths to store, such as issues/users")
    steps.add_parser("collect", parents=[tenant], help="collect what changed, as a stage of a run")

    collect = steps.add_parser(
        "run", parents=[tenant], help="collect twice into a local file and check the data"
    )
    collect.add_argument("vendor")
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

    replayed = steps.add_parser(
        "cases", help="collect each case of a vendor from recorded answers and check what it did"
    )
    replayed.add_argument("vendor", nargs="?", help="the vendor; every vendor when omitted")
    replayed.add_argument("--case", help="the name of the one case to run")
    replayed.add_argument(
        "--record",
        action="store_true",
        help="ask the vendor for every answer that is not recorded yet, and keep it",
    )
    replayed.add_argument("--secret-from", **SECRET)

    tested = steps.add_parser(
        "test", help="run every check that needs no key: the definitions and the cases"
    )
    tested.add_argument(
        "--live",
        action="store_true",
        help="also check against what each vendor publishes now, which needs the network",
    )
    arguments = parser.parse_args()
    if arguments.step in {"check", "compare"} and arguments.version and not arguments.vendor:
        parser.error("--version needs the name of a vendor")
    return arguments


def print_tree(arguments: argparse.Namespace) -> None:
    """Print the nodes of a source file that a selection can tick, each by its path."""
    path = source_file.source_path(folder_of(arguments.vendor), arguments.version)
    notes = {
        selection.How.LIST: "",
        selection.How.PER: "per row of the table above",
        selection.How.INSIDE: "inside the rows of the table above",
    }
    for node in selection.nodes(yaml.safe_load(path.read_text())):
        indent = "  " * len(node.above)
        note = notes[node.how] if node.stored else "a list only, not a table"
        print(f"{indent}{node.path:<{52 - len(indent)}}{note}")


def failed_checks(*, live: bool) -> list[str]:
    """Run every check that needs no key, and return the ones that found something.

    With `live`, the definitions are also checked against what each vendor publishes now.
    """
    every = {"vendor": None, "version": None, "secret_from": None}
    checks = [
        ("the definitions", check.main, argparse.Namespace(**every, live=False)),
        ("the cases", cases.main, argparse.Namespace(**every, case=None, record=False)),
    ]
    if live:
        title = "the definitions against what each vendor publishes now"
        checks.append((title, check.main, argparse.Namespace(**every, live=True)))
    failed = []
    for title, step, given in checks:
        print(f"== {title}", flush=True)
        try:
            step(given)
        except SystemExit as stopped:
            if stopped.code:
                failed.append(title)
    return failed


def main() -> None:
    arguments = arguments_of()
    if arguments.step == "test":
        failed = failed_checks(live=arguments.live)
        print("== " + (f"failed: {', '.join(failed)}" if failed else "everything passes"))
        sys.exit(1 if failed else 0)
    if arguments.step == "run":
        run.main(arguments)
        return
    if arguments.step == "collect":
        collect.main(arguments)
        return
    if arguments.step == "check":
        check.main(arguments)
        return
    if arguments.step == "compare":
        compare.main(arguments)
        return
    if arguments.step == "cases":
        cases.main(arguments)
        return
    if arguments.step == "tree":
        print_tree(arguments)
        return
    if arguments.step == "tables":
        tables.main(arguments)
        return
    if arguments.step == "types":
        entity_types.main(arguments)
        return
    if arguments.step == "dbt":
        dbt.main(arguments)
        return
    vendor = Vendor.load(arguments.vendor)
    importlib.import_module(f"kinds.{vendor.kind}.{arguments.step}").main(vendor, arguments)


if __name__ == "__main__":
    main()
