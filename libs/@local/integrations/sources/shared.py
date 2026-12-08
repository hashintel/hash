"""What the GraphQL and the REST scripts share: versions of a source file and checks of collected data."""

import re
from collections.abc import Mapping
from pathlib import Path

import yaml

# The field that each type of dlt's auth setting keeps its secret in.
SECRET_FIELD = {"bearer": "token", "api_key": "api_key"}


class Indented(yaml.SafeDumper):
    """Writes list items indented below their key."""

    def increase_indent(self, flow: bool = False, indentless: bool = False) -> None:  # ruff: ignore[boolean-type-hint-positional-argument, boolean-default-value-positional-argument, unused-method-argument]
        return super().increase_indent(flow, indentless=False)


def auth_with(auth: Mapping[str, str], secret: str) -> dict[str, str]:
    """Return the auth setting `auth` with a tenant's `secret` in it.

    A source file holds the `auth` setting of dlt's REST source without its secret.
    """
    return {**auth, SECRET_FIELD[auth["type"]]: secret}


def path_values(spec: dict) -> list[str]:
    """Return the names of the values a tenant gives to fill the paths of a source file.

    A path names them as placeholders: `/repos/{owner}/{repo}/issues` needs `owner` and `repo`.
    A placeholder with a dot is filled by dlt, from the row of a parent or from a cursor.
    """
    names: list[str] = []
    for table in spec["resources"]:
        for name in re.findall(r"\{(\w+)\}", table.get("endpoint", {}).get("path", "")):
            if name not in names:
                names.append(name)
    return names


def source_versions(folder: Path) -> list[int]:
    """Return the versions of the source file that `folder` holds, oldest first."""
    return sorted(
        int(path.name.split(".")[1].removeprefix("v")) for path in folder.glob("source.v*.yaml")
    )


def source_path(folder: Path, version: int | None = None) -> Path:
    """Return the source file of `version` in `folder`, or of the newest version when none is given.

    A source file holds the tables that are collected, with their columns, relations and fetch
    settings. A version is never changed after it is written: a change is a new file.
    """
    if version is None:
        versions = source_versions(folder)
        if not versions:
            raise FileNotFoundError(f"{folder} has no source file: run generate.py")
        version = versions[-1]
    return folder / f"source.v{version}.yaml"


def changes_between(previous: dict, source: dict, fetch_key: str) -> list[tuple[str, str]]:
    """Return what differs between two source files, each as `additive` or `breaking`.

    A change is additive when rows collected under the previous file still fit the new one: a new
    table, a new column that can be null, a new relation, or other fetch settings. Any other
    change is breaking. `fetch_key` is the key of a table that holds its fetch settings.
    """
    changes: list[tuple[str, str]] = []
    before = {table["name"]: table for table in previous["resources"] if "columns" in table}
    after = {table["name"]: table for table in source["resources"] if "columns" in table}
    changes += [("additive", f"table {name} added") for name in after.keys() - before.keys()]
    changes += [("breaking", f"table {name} removed") for name in before.keys() - after.keys()]
    for name in sorted(before.keys() & after.keys()):
        old, new = before[name], after[name]
        if old["primary_key"] != new["primary_key"]:
            changes.append(("breaking", f"{name}: primary key changed"))
        for column in sorted(new["columns"].keys() - old["columns"].keys()):
            nullable = new["columns"][column].get("nullable", True)
            kind = "additive" if nullable else "breaking"
            changes.append((kind, f"{name}.{column} added" + ("" if nullable else ", not null")))
        changes += [
            ("breaking", f"{name}.{column} removed")
            for column in sorted(old["columns"].keys() - new["columns"].keys())
        ]
        for column in sorted(old["columns"].keys() & new["columns"].keys()):
            was, now = old["columns"][column], new["columns"][column]
            if was["data_type"] != now["data_type"]:
                changes.append((
                    "breaking",
                    f"{name}.{column}: {was['data_type']} became {now['data_type']}",
                ))
            if was.get("nullable", True) != now.get("nullable", True):
                state = "can now be null" if now.get("nullable", True) else "is now not null"
                changes.append(("breaking", f"{name}.{column} {state}"))
            if was.get("x-origin") != now.get("x-origin"):
                changes.append((
                    "additive",
                    f"{name}.{column} is now read from {now.get('x-origin')}",
                ))
        relations_before = {relation["label"]: relation for relation in old.get("x-references", [])}
        relations_after = {relation["label"]: relation for relation in new.get("x-references", [])}
        changes += [
            ("additive", f"{name}: relation {label} added")
            for label in sorted(relations_after.keys() - relations_before.keys())
        ]
        changes += [
            ("breaking", f"{name}: relation {label} removed or changed")
            for label in sorted(relations_before.keys())
            if relations_after.get(label) != relations_before[label]
        ]
        if old.get(fetch_key) != new.get(fetch_key):
            changes.append(("additive", f"{name}: fetch settings changed"))
    if previous["client"] != source["client"]:
        changes.append(("additive", "client settings changed"))
    return changes


def write_next_version(folder: Path, source: dict, fetch_key: str, header: str) -> None:
    """Write `source` as the next version in `folder` when it differs from the newest version.

    A version is never overwritten. The first version is 1.
    """
    versions = source_versions(folder)
    source["x-version"] = 1
    changes: list[tuple[str, str]] = []
    if versions:
        newest = source_path(folder)
        changes = changes_between(yaml.safe_load(newest.read_text()), source, fetch_key)
        if not changes:
            print(f"{newest.name} is current: nothing written")
            return
        source["x-version"] = versions[-1] + 1
    path = source_path(folder, source["x-version"])
    body = yaml.dump(source, Dumper=Indented, sort_keys=False, width=1000, default_flow_style=False)
    path.write_text(header + body)
    breaking = [description for kind, description in changes if kind == "breaking"]
    additive = [description for kind, description in changes if kind == "additive"]
    print(f"wrote {path.name}: {len(breaking)} breaking and {len(additive)} additive changes")
    for description in breaking:
        print(f"  breaking  {description}")
    for description in additive:
        print(f"  additive  {description}")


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
