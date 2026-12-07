"""A dlt source built from a source file whose tables are fetched over REST.

dlt's REST source reads the lists. Its resources are not loaded as they are: each table of the
source file is a dlt transformer that turns the items of a list into rows of the declared
columns. One list can so fill several tables: its own, a table of the objects inside its items,
and a table with a row for every element of an array of its items.
"""

import copy
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path

import dlt
import yaml
from dlt.extract import DltResource, DltSource
from dlt.sources.rest_api import rest_api_resources

type Json = dict[str, Json] | list[Json] | str | float | bool | None
type Rows = Callable[[dict[str, Json]], Iterator[dict[str, Json]]]

FREEZE = {"columns": "freeze", "data_type": "freeze"}


def fetched(name: str) -> str:
    """Return the name of the dlt resource that reads the list of the table `name`."""
    return f"fetched_{name}"


def value_at(item: Json, path: list[str]) -> Json:
    """Return the value at `path` in `item`, or None when a step of the path is absent."""
    for name in path:
        if not isinstance(item, dict):
            return None
        item = item.get(name)
    return item


def own_rows(table: Mapping[str, Json]) -> Rows:
    """Return the function that turns an item of the table's own list into its row.

    A column is read at its origin: `issue.user.id` is the `id` of the item's `user`. A column
    with `x-parent` is read from the field that dlt copied from the parent's row.
    """
    parent = str(table.get("x-parent-table", ""))
    paths = {}
    for name, column in table["columns"].items():
        if "x-parent" in column:
            paths[name] = [f"_{fetched(parent)}_{column['x-parent']}"]
        else:
            paths[name] = str(column["x-origin"]).split(".")[1:]

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        yield {name: value_at(item, path) for name, path in paths.items()}

    return rows


def embedded_rows(table: Mapping[str, Json], path: str, seen: set[Json]) -> Rows:
    """Return the function that turns the objects at `path` in an item into rows of `table`.

    The same object is inside many items: one user wrote many comments. `seen` holds the keys
    that were already written in this collection, so that each key is written once.
    """
    columns = {
        name: str(column["x-origin"]).split(".")[1:] for name, column in table["columns"].items()
    }
    key = str(table["primary_key"])

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        found = item.get(path)
        for element in found if isinstance(found, list) else [found]:
            if isinstance(element, dict) and element.get(key) not in seen:
                seen.add(element.get(key))
                yield {name: value_at(element, origin) for name, origin in columns.items()}

    return rows


def link_rows(table: Mapping[str, Json]) -> Rows:
    """Return the function that yields one row for every element of an array of an item."""
    array = str(table["x-link"]["array"])
    left, right = table["columns"]

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        elements = item.get(array)
        for element in elements if isinstance(elements, list) else []:
            if isinstance(element, dict) and element.get("id") is not None:
                yield {left: item["id"], right: element["id"]}

    return rows


def shaped(parent: DltResource, table: Mapping[str, Json], name: str, rows: Rows) -> DltResource:
    """Return the dlt transformer that writes the rows `rows` makes from `parent` into `table`."""

    def transform(items: Json) -> Iterator[dict[str, Json]]:
        for item in items if isinstance(items, list) else [items]:
            if isinstance(item, dict):
                yield from rows(item)

    resource = dlt.transformer(
        transform,
        data_from=parent,
        name=name,
        table_name=str(table["name"]),
        primary_key=table["primary_key"],
        columns=table["columns"],
        # A row of another type than the file declares fails the run.
        schema_contract=FREEZE,
    )
    # dlt keeps one `references` entry per referenced table, so relations travel as an annotation.
    annotations = {key: value for key, value in table.items() if key.startswith("x-")}
    resource.apply_hints(additional_table_hints=annotations)
    return resource


def set_initial_value(endpoint: dict, since: str) -> None:
    """Set where the first collection starts, in every cursor of `endpoint`."""
    cursors = [endpoint.get("incremental"), *endpoint.get("params", {}).values()]
    for cursor in cursors:
        if isinstance(cursor, dict) and "initial_value" in cursor:
            cursor["initial_value"] = since


def rest_source(
    path: Path,
    scope: Mapping[str, str],
    authorization: str | None = None,
    since: str | None = None,
) -> DltSource:
    """Return the dlt source the source file at `path` describes.

    `scope` holds the tenant's settings that fill the placeholders of the paths, such as the
    owner and the name of a repository. `since` is where the first collection starts.
    """
    spec = yaml.safe_load(path.read_text())
    client = copy.deepcopy(spec["client"])
    if authorization:
        client["headers"] = {**client.get("headers", {}), "Authorization": authorization}

    lists = []
    for table in spec["resources"]:
        if "endpoint" not in table:
            continue
        endpoint = copy.deepcopy(table["endpoint"])
        for name, value in scope.items():
            endpoint["path"] = endpoint["path"].replace(f"{{{name}}}", value)
        endpoint["path"] = endpoint["path"].replace("{resources.", "{resources.fetched_")
        if since:
            set_initial_value(endpoint, since)
        lists.append({
            "name": fetched(table["name"]),
            "endpoint": endpoint,
            "selected": False,
            **(
                {"include_from_parent": table["include_from_parent"]}
                if "include_from_parent" in table
                else {}
            ),
        })
    read = {
        resource.name: resource
        for resource in rest_api_resources({
            "client": client,
            "resource_defaults": copy.deepcopy(spec.get("resource_defaults", {})),
            "resources": lists,
        })
    }

    tables = []
    for table in spec["resources"]:
        name = table["name"]
        if "endpoint" in table:
            tables.append(shaped(read[fetched(name)], table, name, own_rows(table)))
        seen: set[Json] = set()
        for place in table.get("x-embedded", []):
            parent = read[fetched(place["table"])]
            part = f"{name}_in_{place['table']}_{place['path']}"
            rows = embedded_rows(table, place["path"], seen)
            tables.append(shaped(parent, table, part, rows))
        if "x-link" in table:
            tables.append(
                shaped(read[fetched(table["x-link"]["table"])], table, name, link_rows(table))
            )

    @dlt.source(name=spec["name"])
    def source() -> list[DltResource]:
        return [*read.values(), *tables]

    return source()
