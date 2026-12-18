"""A vendor's folder and the settings a person wrote for it."""

import importlib.util
import sys
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml
from jsonschema import Draft202012Validator

from common import source_file

VENDORS = Path(__file__).resolve().parents[1] / "vendors"
# The made-up vendor that the shared code is checked against is a vendor of the tests.
TESTS = Path(__file__).resolve().parents[1] / "tests"
KINDS = Path(__file__).resolve().parents[1] / "kinds"
TYPES_SCHEMA = Path(__file__).resolve().parent / "types.schema.yaml"


def folder_of(name: str) -> Path:
    """Return the folder of the vendor `name`: in `vendors`, or in `tests` for a made-up one."""
    tested = TESTS / name
    return tested if (tested / "vendor.yaml").exists() else VENDORS / name


def vendor_names() -> list[str]:
    """Return the name of every vendor, the made-up ones of the tests among them."""
    return sorted(
        path.parent.name for root in (VENDORS, TESTS) for path in root.glob("*/vendor.yaml")
    )


def merged(held: dict, change: dict) -> dict:
    """Return `held` with `change` laid over it, as a JSON merge patch is.

    A mapping of `change` is merged into the mapping of the same key. Any other value takes the
    place of what `held` has, and null removes the key.
    """
    result = dict(held)
    for key, value in change.items():
        if value is None:
            result.pop(key, None)
        elif isinstance(value, dict) and isinstance(result.get(key), dict):
            result[key] = merged(result[key], value)
        else:
            result[key] = value
    return result


class RefusedError(Exception):
    """Settings or a description that no source file can be made from, and what is wrong."""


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
        folder = folder_of(name)
        try:
            return cls.of(folder, yaml.safe_load((folder / "vendor.yaml").read_text()))
        except RefusedError as error:
            sys.exit(str(error))

    @classmethod
    def of(cls, folder: Path, settings: dict) -> Vendor:
        """Return the vendor of `folder` with `settings`.

        Raises `RefusedError` when the settings do not fit the schema of the vendor's kind.
        """
        # The schema of the vendor's kind of API lists every setting and the kind of its value.
        schema = yaml.safe_load(
            (KINDS / str(settings.get("api")) / "vendor.schema.yaml").read_text()
        )
        errors = sorted(Draft202012Validator(schema).iter_errors(settings), key=str)
        lines = [
            f"  {'.'.join(map(str, error.path)) or 'vendor.yaml'}: {error.message}"
            for error in errors
        ]
        # The `types` block is the same for every kind of API, and has a schema of its own.
        if isinstance(settings.get("types"), dict):
            types_schema = yaml.safe_load(TYPES_SCHEMA.read_text())
            lines += [
                f"  {'.'.join(map(str, ['types', *error.path]))}: {error.message}"
                for error in sorted(
                    Draft202012Validator(types_schema).iter_errors(settings["types"]), key=str
                )
            ]
        if lines:
            raise RefusedError(
                f"{folder.name}/vendor.yaml does not fit {schema['title'].lower()}:\n"
                + "\n".join(lines)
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

    def function(self, name: str) -> Callable[..., Any]:
        """Return the Python function of the vendor's folder that `name` names.

        `describe.openapi` is the function `openapi` of `describe.py`.
        """
        file_name, function_name = name.split(".")
        found = importlib.util.spec_from_file_location(
            f"{self.folder.name}_{file_name}", self.folder / f"{file_name}.py"
        )
        if found is None or found.loader is None:
            raise ImportError(f"{file_name}.py of {self.folder.name} cannot be loaded")
        module = importlib.util.module_from_spec(found)
        found.loader.exec_module(module)
        return getattr(module, function_name)

    def source_path(self, version: int | None = None) -> Path:
        return source_file.source_path(self.folder, version)
