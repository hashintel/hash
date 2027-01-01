"""The steps that make a vendor's source file.

    uv run sources.py pin github
    uv run sources.py inventory github
    uv run sources.py generate github
    uv run sources.py check github
    uv run sources.py check
    uv run sources.py tables
    uv run sources.py test

`pin`, `inventory` and `generate` are done by the code for the vendor's kind of API, which
`vendor.yaml` names. `check` generates again and compares, for every kind.
"""

import argparse
import importlib
import sys
from typing import Any

from common import check, tables
from common.vendor import Vendor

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

    tested = steps.add_parser("test", help="run every check that needs no key: the definitions")
    tested.add_argument(
        "--live",
        action="store_true",
        help="also check against what each vendor publishes now, which needs the network",
    )
    arguments = parser.parse_args()
    if arguments.step == "check" and arguments.version and not arguments.vendor:
        parser.error("--version needs the name of a vendor")
    return arguments


def failed_checks(*, live: bool) -> list[str]:
    """Run every check that needs no key, and return the ones that found something.

    With `live`, the definitions are also checked against what each vendor publishes now.
    """
    every = {"vendor": None, "version": None, "secret_from": None}
    checks = [("the definitions", check.main, argparse.Namespace(**every, live=False))]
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
    if arguments.step == "check":
        check.main(arguments)
        return
    if arguments.step == "tables":
        tables.main(arguments)
        return
    vendor = Vendor.load(arguments.vendor)
    importlib.import_module(f"kinds.{vendor.kind}.{arguments.step}").main(vendor, arguments)


if __name__ == "__main__":
    main()
