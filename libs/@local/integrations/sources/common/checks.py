"""Checks of collected data against the source file it was collected with.

The checks are SQL statements on the collected tables, so they do not depend on where the rows
came from.
"""

from collections.abc import Callable
from typing import Any

from common.selection import How, Plan, nodes

Execute = Callable[..., Any]
"""Runs a statement of SQL and returns its rows, as the SQL client of a dlt pipeline does."""
"""Runs a SQL statement on the collected data and returns its rows."""


def repeated_keys(spec: dict, tables: set[str], execute: Execute) -> list[str]:
    """Return the tables whose key holds a value more than once."""
    repeated = []
    for table in spec["resources"]:
        name = table["name"]
        if name not in tables:
            continue
        key = table["primary_key"]
        columns = f"({', '.join(key)})" if isinstance(key, list) else key
        if execute(f"select count(*) - count(distinct {columns}) from {name}")[0][0]:
            repeated.append(name)
    return repeated


def covered(with_list: set[str], stored: Plan, table: str, target: str) -> bool:
    """Return whether a selection stores the rows that a reference of `table` can point at.

    A referenced table with a list of its own, one of `with_list`, has to be stored. A
    referenced table that is only found inside other rows, such as users inside issues, has to
    be stored from every list that the rows of `table` come from.
    """
    if target in with_list:
        return stored.stores(target, target)
    sources = {source for name, source in stored.pieces if name == table}
    return bool(sources) and all(stored.stores(target, source) for source in sources)


def check_data(spec: dict, loaded: list[str], stored: Plan, execute: Execute, dataset: str) -> None:
    """Print what the collected data says about the keys and the references of `spec`.

    No key may hold a value twice. A reference is resolved when every value finds a row of the
    referenced table. It is not exercised when it has no value to test: such a reference is
    unproven, not confirmed. A reference is left out when the selection does not store the rows
    it points at, or when one of its tables failed.
    """
    existing = {
        row[0]
        for row in execute(
            f"select table_name from information_schema.tables where table_schema = '{dataset}'"
        )
    }
    collected = set(loaded)
    with_list = {node.table for node in nodes(spec) if node.how is not How.INSIDE}
    print(
        "tables with a repeated key:", repeated_keys(spec, collected & existing, execute) or "none"
    )

    resolved = values_with_row = left_out = 0
    without_row: list[str] = []
    not_exercised: list[str] = []
    for table in spec["resources"]:
        for reference in table.get("x-references", []):
            name, target = table["name"], reference["referenced_table"]
            column, target_column = reference["columns"][0], reference["referenced_columns"][0]
            label = f"{name}.{column} -> {target}.{target_column}"
            if name not in collected or not covered(with_list, stored, name, target):
                left_out += 1
                continue
            # A table without rows is not created at the destination.
            if name not in existing or target not in existing:
                not_exercised.append(label)
                continue
            values, missing = execute(
                f"select count({column}), count(*) filter (where {column} is not null "
                f"and {column} not in (select {target_column} from {target})) from {name}"
            )[0]
            if not values:
                not_exercised.append(label)
            elif missing:
                without_row.append(f"{label}: {missing} of {values} values have no row")
            else:
                resolved += 1
                values_with_row += values
    print(f"references resolved: {resolved}, with {values_with_row} values")
    print(f"references with values that have no row: {len(without_row)}")
    for line in without_row:
        print(f"  {line}")
    print(f"references not exercised, because no value was collected: {len(not_exercised)}")
    for line in not_exercised:
        print(f"  {line}")
    print(f"references left out, because the selection does not store their rows: {left_out}")
