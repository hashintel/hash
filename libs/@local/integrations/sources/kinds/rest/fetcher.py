"""A dlt source built from a source file whose tables are fetched over REST.

dlt's REST source reads the lists. Its resources are not loaded as they are: each table of the
source file is a dlt transformer that turns the items of a list into rows of the declared
columns. One list can so fill several tables: its own, a table of the objects inside its items,
and a table with a row for every element of an array of its items.
"""

import copy
import importlib.util
import sys
from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from typing import Any

import dlt
import yaml
from common import selection, source_file
from common.connection import Connection
from dlt.extract import DltResource, DltSource
from dlt.sources.helpers.requests import Client, Response, Session
from dlt.sources.rest_api import rest_api_resources

type Json = Any
type Rows = Callable[[dict[str, Json]], Iterator[dict[str, Json]]]

FREEZE = {"columns": "freeze", "data_type": "freeze"}


def fetched(name: str) -> str:
    """Return the name of the dlt resource that reads the list of the table `name`."""
    return f"fetched_{name}"


def value_at(item: Json, path: list[str]) -> Json:
    """Return the value at `path` in `item`, or None when a step of the path is absent.

    A step into a list reads a list of names and values: it takes the value of the element with
    that name. Names match without regard to case, and of several elements the last one counts.
    A step in braces names the field that holds the key to read.
    """
    for step in path:
        name = step
        if isinstance(item, dict) and step.startswith("{"):
            # The step is named by a field of the item: `{type}` is the key that `type` holds.
            name = str(item.get(step[1:-1]))
        if isinstance(item, list):
            values = [
                element.get("value")
                for element in item
                if isinstance(element, dict) and str(element.get("name")).lower() == name.lower()
            ]
            item = values[-1] if values else None
        elif isinstance(item, dict):
            item = item.get(name)
        else:
            return None
    return item


def own_rows(table: Mapping[str, Json]) -> Rows:
    """Return the function that turns an item of the table's own list into its row.

    A column is read at its origin: `issue.user.id` is the `id` of the item's `user`. A column
    with `x-parent` is read from the field that dlt copied from the parent's row. A column with
    `x-python` is read from the field of its name, which the table's Python function adds.
    """
    parent = str(table.get("x-parent-table", ""))
    paths = {}
    for name, column in table["columns"].items():
        if "x-parent" in column:
            paths[name] = [f"_{fetched(parent)}_{column['x-parent']}"]
        elif "x-origin" in column:
            paths[name] = str(column["x-origin"]).split(".")[1:]
        elif column.get("x-python"):
            # The table's Python function gives the value, under the column's name.
            paths[name] = [name]

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        yield {name: value_at(item, path) for name, path in paths.items()}

    return rows


def embedded_rows(table: Mapping[str, Json], path: str | None, seen: set[Json]) -> Rows:
    """Return the function that turns the objects at `path` in an item into rows of `table`.

    Without a path the item itself is the object: a member of a team is a user.

    The same object is inside many items: one user wrote many comments. `seen` holds the keys
    that were already written in this collection, so that each key is written once.
    """
    columns = {
        name: str(column["x-origin"]).split(".")[1:]
        for name, column in table["columns"].items()
        if "x-origin" in column
    }
    key = columns[str(table["primary_key"])]

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        found = item.get(path) if path else item
        for element in found if isinstance(found, list) else [found]:
            # An object without its key stands for no row: Drive names a comment's author only.
            identifier = value_at(element, key)
            if identifier is not None and identifier not in seen:
                seen.add(identifier)
                yield {name: value_at(element, origin) for name, origin in columns.items()}

    return rows


def link_rows(table: Mapping[str, Json]) -> Rows:
    """Return the function that yields one row for every element of an array of an item."""
    array = str(table["x-link"]["array"])
    left, right = table["primary_key"]
    # The origin of the left column is the key of the item. The origin of the right column ends
    # with the field of an element that holds its id.
    key = str(table["columns"][left]["x-origin"]).split(".")[1:]
    field = str(table["columns"][right]["x-origin"]).split(".")[2:]

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        elements = item.get(array)
        for element in elements if isinstance(elements, list) else []:
            # An element is an object with an id, or the id itself.
            identifier = value_at(element, field)
            if identifier is not None:
                yield {left: value_at(item, key), right: identifier}

    return rows


def delete_rows(table: Mapping[str, Json]) -> Rows:
    """Return the function that yields the rows to delete, which the items of a Python list name.

    An item with `deleted` deletes the row with its `id`. In a table with a row per element of an
    array, each id in the item's `removed` deletes the row of that element. The column that
    marks a row to delete is the one the source file declares with `hard_delete`.
    """
    key = table["primary_key"]
    marker = next(name for name, column in table["columns"].items() if column.get("hard_delete"))

    def rows(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        if isinstance(key, list):
            left, right = key
            removed = item.get("removed")
            for element in removed if isinstance(removed, list) else []:
                yield {left: item["id"], right: element, marker: True}
        elif item.get("deleted"):
            yield {key: item["id"], marker: True}

    return rows


def python_function(path: Path, table: Mapping[str, Json]) -> Callable[..., Any]:
    """Return the Python function that a table names.

    `feed.changed_messages` is the function `changed_messages` of `feed.py` in the folder of the
    source file.
    """
    file_name, function_name = str(table["x-python"]).split(".")
    module_name = f"{path.parent.name}_{file_name}"
    found = importlib.util.spec_from_file_location(module_name, path.parent / f"{file_name}.py")
    if found is None or found.loader is None:
        raise ImportError(f"{file_name}.py of {path.parent.name} cannot be loaded")
    module = importlib.util.module_from_spec(found)
    # dlt looks a resource's function up by the name of its module.
    sys.modules[module_name] = module
    found.loader.exec_module(module)
    return getattr(module, function_name)


def python_list(path: Path, table: Mapping[str, Json], *arguments: object) -> DltResource:
    """Return the dlt resource that the Python function a table names builds.

    The function is called with the resource's name and `arguments`.
    """
    return python_function(path, table)(fetched(str(table["name"])), *arguments)


def python_below(
    path: Path, table: Mapping[str, Json], parent: DltResource, client: Mapping[str, Json]
) -> DltResource:
    """Return the dlt transformer that a table's Python function fills from its parent's rows.

    The function is called once with the client settings, and returns the function that yields
    the items below one row of the parent. Each item gets the fields that the table copies from
    the parent's row, under the names dlt gives them in a list that is read per row of a parent.
    """
    of_row = python_function(path, table)(client)
    parent_name = fetched(str(table["x-parent-table"]))
    copied = [str(field) for field in table.get("include_from_parent", [])]

    def below(rows: Json) -> Iterator[list[dict[str, Json]]]:
        for row in rows if isinstance(rows, list) else [rows]:
            if isinstance(row, dict):
                fields = {f"_{parent_name}_{field}": row.get(field) for field in copied}
                yield [{**item, **fields} for item in of_row(row)]

    return dlt.transformer(
        below, data_from=parent, name=fetched(str(table["name"])), selected=False
    )


def shaped(parent: DltResource, table: Mapping[str, Json], name: str, rows: Rows) -> DltResource:
    """Return the dlt transformer that writes the rows `rows` makes from `parent` into `table`."""

    def transform(items: Json) -> Iterator[dict[str, Json]]:
        for item in items if isinstance(items, list) else [items]:
            if isinstance(item, dict):
                yield from rows(item)

    # The hints of a table are dlt's own, as the source file holds them.
    resource = dlt.transformer(  # ty: ignore[no-matching-overload]
        transform,
        data_from=parent,
        name=name,
        table_name=str(table["name"]),
        primary_key=table["primary_key"],
        columns=table["columns"],
        # A row of another type than the file declares fails the run.
        schema_contract=FREEZE,
    )
    # dlt's own `references` keeps one entry per referenced table, so they travel as an annotation.
    annotations = {key: value for key, value in table.items() if key.startswith("x-")}
    resource.apply_hints(additional_table_hints=annotations)
    return resource


def fail(response: Response, *_arguments: object, **_options: object) -> None:
    """Fail the collection on an answer that the source file names as a failure.

    dlt can ignore an answer or hand it to a function. It has no action of its own that fails
    on an answer whose status code says that the request went well.
    """
    raise RuntimeError(f"{response.request.path_url} failed: {response.text[:200]}")


def sending_again(throttled: list[Mapping[str, Json]]) -> Session:
    """Return the HTTP session that sends a request again when its answer is one of `throttled`.

    dlt's HTTP client sends a request again when the answer has the status 429 or a 5xx one: for
    as many attempts as its setting `request_max_attempts` allows, and after a wait that doubles
    with every attempt, or that the answer's `Retry-After` header names. After the last attempt
    the answer is handled as that of any request. The client takes a condition that names more
    such answers, and its session is the one that dlt's REST source and REST client send with.
    """

    def named(response: Response | None, _error: BaseException | None) -> bool:
        # An answer that a response action ignored or failed on arrives here without a response.
        return response is not None and any(
            response.status_code == answer["status_code"]
            and answer.get("content", "") in response.text
            for answer in throttled
        )

    # A list judges the status of an answer itself, as with the session that dlt makes for it.
    return Client(raise_for_status=False, retry_condition=named).session


def set_initial_value(endpoint: dict, since: str) -> None:
    """Set where the first collection starts, in every cursor of `endpoint`."""
    cursors = [endpoint.get("incremental"), *endpoint.get("params", {}).values()]
    for cursor in cursors:
        if isinstance(cursor, dict) and "initial_value" in cursor:
            cursor["initial_value"] = since


def groups(_spec: Mapping[str, Json], tables: list[str]) -> list[list[str]]:
    """Return the tables in the groups that are collected together.

    One response can fill several tables, and a table with a parent is read from the parent's
    rows, so all tables are collected together.
    """
    return [tables]


def reads(source: DltSource) -> set[str]:
    """Return the lists that dlt reads to fill the tables of `source`.

    A table is a transformer. dlt reads the list it depends on, and the lists above that one.
    """
    lists: set[str] = set()
    for resource in source.selected_resources.values():
        pipe = resource._pipe.parent  # ruff: ignore[private-member-access]
        while pipe is not None:
            lists.add(pipe.name.removeprefix("fetched_"))
            pipe = pipe.parent
    return lists


def source(path: Path, connection: Connection) -> DltSource:
    """Return the dlt source that the source file at `path` describes, for one tenant."""
    spec = yaml.safe_load(path.read_text(encoding="utf-8"))
    client = copy.deepcopy(spec["client"])
    values, since = connection.values, connection.since
    if connection.secret:
        client["auth"] = source_file.auth_with(client["auth"], connection.secret)
    else:
        client.pop("auth", None)
    # The source file names the answers, and dlt takes the session that sends again after one.
    # Without a session dlt makes its own. A Python function of the vendor's folder finds the
    # session in the client settings.
    throttled = client.pop("x-throttled", None)
    client["session"] = sending_again(throttled) if throttled else None

    lists: list[dict | DltResource] = []
    built = {}
    for table in spec["resources"]:
        if "x-python" in table and "x-parent-table" not in table:
            resource = python_list(path, table, client, values, since)
            built[resource.name] = resource
            lists.append(resource)
        if "endpoint" not in table:
            continue
        endpoint = copy.deepcopy(table["endpoint"])
        # dlt fills a placeholder of the path from the parameter of its name.
        in_path = {
            name: value for name, value in values.items() if f"{{{name}}}" in endpoint["path"]
        }
        if in_path:
            endpoint["params"] = {**endpoint.get("params", {}), **in_path}
        endpoint["path"] = endpoint["path"].replace("{resources.", "{resources.fetched_")
        # A parent's field can also fill a query parameter.
        for name, value in endpoint.get("params", {}).items():
            if isinstance(value, str):
                endpoint["params"][name] = value.replace("{resources.", "{resources.fetched_")
        if since:
            set_initial_value(endpoint, since)
        for action in endpoint.get("response_actions", []):
            # The source file names the action, and dlt takes the function that does it.
            if action["action"] == "fail":
                action["action"] = fail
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
        **built,
        **{
            resource.name: resource
            # The configuration is dlt's own, as the source file holds it.
            for resource in rest_api_resources({  # ty: ignore[invalid-argument-type]
                "client": client,
                "resource_defaults": copy.deepcopy(spec.get("resource_defaults", {})),
                "resources": lists,  # ty: ignore[invalid-argument-type]
            })
        },
    }

    for table in spec["resources"]:
        if "x-python" in table and "x-parent-table" in table:
            parent = read[fetched(table["x-parent-table"])]
            read[fetched(table["name"])] = python_below(path, table, parent, client)

    # A list is read when a table that the selection stores is made from it. dlt reads the
    # list a transformer depends on, and loads only the transformers.
    stored = selection.plan(spec, connection.select)
    tables = []
    for table in spec["resources"]:
        name = table["name"]
        read_by_itself = "endpoint" in table or "x-python" in table
        if read_by_itself and "columns" in table and stored.stores(name, name):
            tables.append(shaped(read[fetched(name)], table, name, own_rows(table)))
        seen: set[Json] = set()
        for place in table.get("x-embedded", []):
            if not stored.stores(name, place["table"]):
                continue
            parent = read[fetched(place["table"])]
            part = "_".join([name, "in", place["table"], *filter(None, [place.get("path")])])
            rows = embedded_rows(table, place.get("path"), seen)
            tables.append(shaped(parent, table, part, rows))
        if "x-link" in table and stored.stores(name, table["x-link"]["table"]):
            tables.append(
                shaped(read[fetched(table["x-link"]["table"])], table, name, link_rows(table))
            )
        if "x-deletes" in table and name in stored.tables:
            parent = read[fetched(table["x-deletes"])]
            tables.append(shaped(parent, table, f"{name}_deleted", delete_rows(table)))

    @dlt.source(name=spec["name"])
    def resources() -> list[DltResource]:
        return [*read.values(), *tables]

    return resources()
