"""A source file: its versions, what differs between two versions, and what a tenant fills in."""

import hashlib
import json
import re
from collections.abc import Mapping
from pathlib import Path
from typing import override

import yaml

# The field that each type of dlt's auth setting keeps its secret in.
SECRET_FIELD = {"bearer": "token", "api_key": "api_key"}

# The keys of a table that are compared one by one when two source files are compared.
COMPARED_AS_TABLE = {"name", "primary_key", "columns", "x-references"}
# The keys of a column that are compared one by one.
COMPARED_AS_COLUMN = {"data_type", "nullable", "x-origin"}
# The keys of a source file that say nothing about what is collected.
NOT_COMPARED = {"resources", "x-version", "x-generated-from", "x-external-id"}
# The keys of a table whose order says nothing: the places that a table is filled from.
UNORDERED = {"x-embedded"}


class Indented(yaml.SafeDumper):
    """Writes list items indented below their key."""

    @override
    def increase_indent(self, flow: bool = False, indentless: bool = False) -> None:
        return super().increase_indent(flow, indentless=False)


def auth_with(auth: Mapping[str, str], secret: str) -> dict[str, str]:
    """Return the auth setting `auth` with a tenant's `secret` in it.

    A source file holds the `auth` setting of dlt's REST source without its secret. Raises
    `ValueError` for a setting that sends the secret in the address of a request: messages of
    failures and recorded answers hold the address.
    """
    if auth.get("location") in {"query", "param"}:
        raise ValueError("a key cannot be sent in the address of a request, only in a header")
    return {**auth, SECRET_FIELD[auth["type"]]: secret}


def digests(paths: list[Path]) -> dict[str, str]:
    """Return the SHA-256 digest of each file, by the file's name.

    A source file records the digests of the files it was generated from. They change with any
    edit of those files, also with one that changes nothing in the source file.
    """
    return {path.name: "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}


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

    A source file holds the tables that are collected, with their columns, references and fetch
    settings. A version is never changed in what it collects: such a change is a new file.
    """
    if version is None:
        versions = source_versions(folder)
        if not versions:
            raise FileNotFoundError(f"{folder} has no source file: run the generate step")
        version = versions[-1]
    return folder / f"source.v{version}.yaml"


def table_changes(name: str, old: dict, new: dict) -> list[tuple[str, str]]:
    """Return what differs in the key, the columns and the references of one table."""
    changes: list[tuple[str, str]] = []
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
        changes += [
            ("additive", f"{name}.{column}: {key} changed")
            for key in sorted((was.keys() | now.keys()) - COMPARED_AS_COLUMN)
            if was.get(key) != now.get(key)
        ]
    references_before = {reference["label"]: reference for reference in old.get("x-references", [])}
    references_after = {reference["label"]: reference for reference in new.get("x-references", [])}
    changes += [
        ("additive", f"{name}: reference {label} added")
        for label in sorted(references_after.keys() - references_before.keys())
    ]
    changes += [
        ("breaking", f"{name}: reference {label} removed or changed")
        for label in sorted(references_before.keys())
        if references_after.get(label) != references_before[label]
    ]
    return changes


def same_value(key: str, old: object, new: object) -> bool:
    """Return whether a table's setting `key` is the same, in any order where order says nothing."""
    if key in UNORDERED and isinstance(old, list) and isinstance(new, list):
        return sorted(json.dumps(item, sort_keys=True) for item in old) == sorted(
            json.dumps(item, sort_keys=True) for item in new
        )
    return old == new


def changes_between(previous: dict, source: dict) -> list[tuple[str, str]]:
    """Return what differs between two source files, each as `additive` or `breaking`.

    A change is additive when rows collected under the previous file still fit the new one: a new
    table, a new column that can be null, a new reference, or another way to fetch. Any other
    change is breaking. An entry without columns is a list that is read and is not a table.
    """
    changes: list[tuple[str, str]] = []
    before = {table["name"]: table for table in previous["resources"]}
    after = {table["name"]: table for table in source["resources"]}
    tables_before = {name for name, table in before.items() if "columns" in table}
    tables_after = {name for name, table in after.items() if "columns" in table}
    changes += [
        ("additive", f"table {name} added") for name in sorted(tables_after - tables_before)
    ]
    changes += [
        ("breaking", f"table {name} removed") for name in sorted(tables_before - tables_after)
    ]
    for name in sorted(tables_before & tables_after):
        changes += table_changes(name, before[name], after[name])
    lists_before, lists_after = before.keys() - tables_before, after.keys() - tables_after
    changes += [("additive", f"list {name} added") for name in sorted(lists_after - lists_before)]
    changes += [("additive", f"list {name} removed") for name in sorted(lists_before - lists_after)]
    for name in sorted(before.keys() & after.keys()):
        old, new = before[name], after[name]
        changes += [
            ("additive", f"{name}: {key} changed")
            for key in sorted((old.keys() | new.keys()) - COMPARED_AS_TABLE)
            if not same_value(key, old.get(key), new.get(key))
        ]
    changes += [
        ("additive", f"{key} changed")
        for key in sorted((previous.keys() | source.keys()) - NOT_COMPARED)
        if previous.get(key) != source.get(key)
    ]
    return changes


def rendered(source: dict, header: str) -> str:
    """Return the text of the file that holds `source`, below the comment line `header`."""
    body = yaml.dump(source, Dumper=Indented, sort_keys=False, width=1000, default_flow_style=False)
    return header + body


def write_next_version(folder: Path, source: dict, header: str) -> None:
    """Write `source` as the next version in `folder` when it differs from the newest version.

    A version is never changed in what it collects. When nothing that is collected differs, the
    newest version is written again in place: it then records the digests of the files it is
    generated from now, and the order they give its columns. The first version is 1.
    """
    versions = source_versions(folder)
    source["x-version"] = 1
    changes: list[tuple[str, str]] = []
    if versions:
        newest = source_path(folder)
        text = newest.read_text()
        changes = changes_between(yaml.safe_load(text), source)
        if not changes:
            source["x-version"] = versions[-1]
            again = rendered(source, header)
            if again == text:
                print(f"{newest.name} is current: nothing written")
            else:
                newest.write_text(again)
                print(f"{newest.name} collects the same: written again in place")
            return
        source["x-version"] = versions[-1] + 1
    path = source_path(folder, source["x-version"])
    path.write_text(rendered(source, header))
    breaking = [description for kind, description in changes if kind == "breaking"]
    additive = [description for kind, description in changes if kind == "additive"]
    print(f"wrote {path.name}: {len(breaking)} breaking and {len(additive)} additive changes")
    for description in breaking:
        print(f"  breaking  {description}")
    for description in additive:
        print(f"  additive  {description}")
