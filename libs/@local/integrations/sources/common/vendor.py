"""A vendor's folder and the settings a person wrote for it."""

import importlib.util
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator

from common import source_file

VENDORS = Path(__file__).resolve().parents[1] / "vendors"
KINDS = Path(__file__).resolve().parents[1] / "kinds"


@dataclass(frozen=True)
class Vendor:
    """A vendor, such as `linear`, as the steps that make its source file see it.

    `settings` is `vendor.yaml`, the one file of the folder that a person writes. Collecting
    data does not read it.
    """

    folder: Path
    settings: dict

    @classmethod
    def load(cls, name: str) -> Vendor:
        """Return the vendor `name`, and refuse a `vendor.yaml` that does not fit its schema."""
        folder = VENDORS / name
        settings = yaml.safe_load((folder / "vendor.yaml").read_text())
        # The schema of the vendor's kind of API lists every setting and the kind of its value.
        schema = yaml.safe_load(
            (KINDS / str(settings.get("api")) / "vendor.schema.yaml").read_text()
        )
        errors = sorted(Draft202012Validator(schema).iter_errors(settings), key=str)
        if errors:
            lines = [
                f"  {'.'.join(map(str, error.path)) or 'vendor.yaml'}: {error.message}"
                for error in errors
            ]
            sys.exit(
                f"{name}/vendor.yaml does not fit {schema['title'].lower()}:\n" + "\n".join(lines)
            )
        return cls(folder=folder, settings=settings)

    @property
    def kind(self) -> str:
        """The kind of API the vendor has, which names the folder of `kinds` that handles it."""
        return self.settings["api"]

    @property
    def inventory_path(self) -> Path:
        """Everything the vendor's API description offers."""
        return self.folder / "inventory.json"

    def function(self, name: str) -> Callable[..., object]:
        """Return the Python function of the vendor's folder that `name` names.

        `describe.openapi` is the function `openapi` of `describe.py`.
        """
        file_name, function_name = name.split(".")
        found = importlib.util.spec_from_file_location(
            f"{self.folder.name}_{file_name}", self.folder / f"{file_name}.py"
        )
        module = importlib.util.module_from_spec(found)
        found.loader.exec_module(module)
        return getattr(module, function_name)

    def source_path(self, version: int | None = None) -> Path:
        return source_file.source_path(self.folder, version)
