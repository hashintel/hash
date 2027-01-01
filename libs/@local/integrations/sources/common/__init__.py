"""What every source shares, whatever kind of API its vendor has."""

import os

# dlt reports how it is used to its makers unless it is told not to. It reads this when it is
# imported, which every other module of this folder does.
os.environ.setdefault("RUNTIME__DLTHUB_TELEMETRY", "false")  # ruff: ignore[non-empty-init-module]
