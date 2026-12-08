"""Checks of collected data against the source file it was collected with."""


def check_data(spec: dict, loaded: list[str], execute, dataset: str) -> None:  # ruff: ignore[missing-type-function-argument]
    """Print the tables with a repeated key and the relations with values that have no row.

    `execute` runs a SQL statement on the collected data and returns its rows.
    """
    existing = {
        row[0]
        for row in execute(
            f"select table_name from information_schema.tables where table_schema = '{dataset}'"
        )
    }
    keys = {}
    for table in spec["resources"]:
        if "primary_key" not in table:
            continue
        key = table["primary_key"]
        keys[table["name"]] = f"({', '.join(key)})" if isinstance(key, list) else key
    repeated = [
        name
        for name in loaded
        if name in existing
        and execute(f"select count(*) - count(distinct {keys[name]}) from {name}")[0][0]
    ]
    print("tables with a repeated key:", repeated or "none")
    checked = with_row = without_row = not_checked = 0
    for table in spec["resources"]:
        for reference in table.get("x-references", []):
            target, column = reference["referenced_table"], reference["columns"][0]
            target_column = reference["referenced_columns"][0]
            if table["name"] not in existing or target not in existing:
                not_checked += 1
                continue
            values, missing = execute(
                f"select count({column}), count(*) filter (where {column} is not null "
                f"and {column} not in (select {target_column} from {target})) from {table['name']}"
            )[0]
            checked += 1
            with_row += values - missing
            without_row += missing
            if missing:
                print(
                    f"  {table['name']}.{column} -> {target}.{target_column}: "
                    f"{missing} of {values} values have no row"
                )
    print(f"relations checked: {checked}, values with a row: {with_row}, without: {without_row}")
    print(f"relations not checked, because a table has no rows or failed: {not_checked}")
