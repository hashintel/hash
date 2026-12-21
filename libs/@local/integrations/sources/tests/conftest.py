"""What the tests of this folder share."""

import sys
from pathlib import Path

import pytest

# The steps are scripts of the folder above, and no installed package.
sys.path.insert(0, str(Path(__file__).parents[1]))


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--live",
        action="store_true",
        help="also check against what each vendor publishes now, which needs the network",
    )


@pytest.fixture
def live(request: pytest.FixtureRequest) -> None:
    """Skip a test that asks a vendor, unless the run was started with `--live`."""
    if not request.config.getoption("--live"):
        pytest.skip("asks the vendor: run with --live")
