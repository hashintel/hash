import re
from importlib.metadata import version
from pathlib import Path

PYODIDE_REQUIREMENTS = (
    Path(__file__).resolve().parents[2] / "typescript" / "pyodide-requirements.txt"
)


def test_browser_bundle_pins_the_tested_optuna() -> None:
    pin = re.search(
        r"^optuna==(\S+)",
        PYODIDE_REQUIREMENTS.read_text(encoding="utf-8"),
        re.MULTILINE,
    )

    assert pin is not None, "pyodide-requirements.txt should pin optuna"
    assert pin.group(1) == version("optuna")
