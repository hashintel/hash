"""A vendor's folder and the settings a person wrote for it."""

import sys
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

    def source_path(self, version: int | None = None) -> Path:
        return source_file.source_path(self.folder, version)
