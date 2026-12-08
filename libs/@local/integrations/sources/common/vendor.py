"""A vendor's folder and the settings a person wrote for it."""

from dataclasses import dataclass
from pathlib import Path

import yaml

from common import source_file

VENDORS = Path(__file__).resolve().parents[1] / "vendors"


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
        folder = VENDORS / name
        return cls(folder=folder, settings=yaml.safe_load((folder / "vendor.yaml").read_text()))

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
