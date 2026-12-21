"""Every check of this folder that needs no key: each vendor is a test.

`uv run sources.py test` runs the same checks and prints what they find.
"""

import argparse

import pytest
from common import check
from common.vendor import Vendor, vendor_names

VENDOR_NAMES = vendor_names()


def definitions_pass(vendor: str, *, live: bool) -> bool:
    given = argparse.Namespace(live=live, version=None, secret_from=None)
    return check.passes(Vendor.load(vendor), given)


@pytest.mark.parametrize("vendor", VENDOR_NAMES)
def test_definitions(vendor: str) -> None:
    """The source file is what the generate step writes now, and it holds by itself."""
    assert definitions_pass(vendor, live=False)


@pytest.mark.usefixtures("live")
@pytest.mark.parametrize("vendor", VENDOR_NAMES)
def test_definitions_against_the_vendor(vendor: str) -> None:
    """The source file still fits what the vendor publishes now."""
    assert definitions_pass(vendor, live=True)
