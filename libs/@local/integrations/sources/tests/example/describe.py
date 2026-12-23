"""Returns the API description of the example vendor, which is written by hand in `api.yaml`."""

from pathlib import Path

import yaml


def openapi(_settings: dict) -> dict:
    return yaml.safe_load((Path(__file__).parent / "api.yaml").read_text())
