"""A dlt source built from a source file whose tables are fetched over GraphQL."""

from collections.abc import Callable, Iterator, Mapping
from pathlib import Path
from typing import Any

import dlt
import yaml
from common import selection, source_file
from common.connection import Connection
from dlt.extract import DltResource, DltSource
from dlt.sources.helpers import requests
from dlt.sources.rest_api.config_setup import create_auth

type Json = Any

Post = Callable[[str, Mapping[str, Json]], Mapping[str, Json]]
"""Sends a query with its variables and returns the `data` of the response."""

START = "1970-01-01T00:00:00.000Z"


class QueryRefusedError(Exception):
    """The API answered a query with errors."""


def origin_path(column: Mapping[str, Json]) -> list[str]:
    """Return the fields from a row to the column's value: `Issue.team.id` is team, id."""
    return str(column["x-origin"]).split(".")[1:]


def fields_of(paths: list[list[str]]) -> str:
    """Return the GraphQL selection that reads every path."""
    tree: dict[str, dict] = {}
    for path in paths:
        node = tree
        for field in path:
            node = node.setdefault(field, {})

    def render(node: dict[str, dict]) -> str:
        return " ".join(
            name if not children else f"{name} {{ {render(children)} }}"
            for name, children in node.items()
        )

    return render(tree)


def value_at(node: Json, path: list[str]) -> Json:
    for field in path:
        if not isinstance(node, dict):
            return None
        node = node[field]
    return node


def argument(value: Json) -> str:
    return str(value).lower() if isinstance(value, bool) else str(value)


def query_for(client: Mapping[str, Json], table: Mapping[str, Json], since: str) -> str:
    """Return the query for one page of `table`, of the rows changed since `since`."""
    fetch = table["graphql"]
    columns = table["columns"]
    if not isinstance(fetch, dict) or not isinstance(columns, dict):
        raise TypeError("a table needs a `graphql` mapping and a `columns` mapping")
    changed = (
        str(client["changed_since"])
        .replace("{cursor}", str(fetch["cursor"]))
        .replace("{value}", since)
    )
    given = fetch.get("arguments") or {}
    arguments = ", ".join([
        f"first: {fetch.get('page_size', client['page_size'])}",
        "after: $after",
        changed,
        *(f"{name}: {argument(value)}" for name, value in dict(given).items()),
    ])
    fields = fields_of([origin_path(column) for column in columns.values()])
    return (
        f"query($after: String) {{ {fetch['field']}({arguments}) "
        f"{{ nodes {{ {fields} }} pageInfo {{ hasNextPage endCursor }} }} }}"
    )


def table_resource(
    client: Mapping[str, Json], table: Mapping[str, Json], post: Post, start: str
) -> DltResource:
    """Return the dlt resource that fetches `table` and declares its schema.

    `start` is the value of the cursor that the first collection starts at.
    """
    fetch = table["graphql"]
    columns = table["columns"]
    if not isinstance(fetch, dict) or not isinstance(columns, dict):
        raise TypeError("a table needs a `graphql` mapping and a `columns` mapping")
    paths = {name: origin_path(column) for name, column in columns.items()}
    cursor_column = next(name for name, path in paths.items() if path == [fetch["cursor"]])
    list_field = str(fetch["field"])

    @dlt.resource(
        name=str(table["name"]),
        primary_key=table["primary_key"],
        columns=columns,
        # A value of another type than the file declares fails the run.
        schema_contract={"columns": "freeze", "data_type": "freeze"},
    )
    def rows(
        # dlt reads the cursor of a resource from the default of this argument.
        cursor: dlt.sources.incremental[str] = dlt.sources.incremental(  # ruff: ignore[function-call-in-default-argument]
            cursor_column, initial_value=start
        ),
    ) -> Iterator[dict[str, Json]]:
        query = query_for(client, table, cursor.start_value or start)
        after: Json = None
        while True:
            page = post(query, {"after": after})[list_field]
            if not isinstance(page, dict):
                raise TypeError(f"`{list_field}` did not return a page")
            nodes, page_info = page["nodes"], page["pageInfo"]
            if not isinstance(nodes, list) or not isinstance(page_info, dict):
                raise TypeError(f"`{list_field}` did not return `nodes` and `pageInfo`")
            for node in nodes:
                yield {name: value_at(node, path) for name, path in paths.items()}
            if not page_info["hasNextPage"]:
                return
            after = page_info["endCursor"]

    # dlt's own `references` keeps one entry per referenced table, so they travel as an annotation.
    annotations = {key: value for key, value in table.items() if key.startswith("x-")}
    rows.apply_hints(additional_table_hints=annotations)
    return rows


def http_post(client: Mapping[str, Json], secret: str | None) -> Post:
    """Return a `Post` that sends queries to the endpoint of `client`, a source file's client.

    `secret` is the tenant's key, which is sent as the `auth` setting of `client` says.
    """
    url = str(client["url"])
    # The setting is dlt's own, as the source file holds it.
    held = source_file.auth_with(client["auth"], secret) if secret else None
    auth = create_auth(held) if held else None  # ty: ignore[invalid-argument-type]

    def post(query: str, variables: Mapping[str, Json]) -> Mapping[str, Json]:
        try:
            response = requests.post(
                url, json={"query": query, "variables": dict(variables)}, auth=auth
            )
        except requests.HTTPError as error:
            refusal = error.response.text if error.response is not None else str(error)
            raise QueryRefusedError(refusal) from None
        body = response.json()
        if body.get("errors"):
            raise QueryRefusedError(body["errors"])
        return body["data"]

    return post


def groups(_spec: Mapping[str, Json], tables: list[str]) -> list[list[str]]:
    """Return the tables in the groups that are collected together.

    Every table has its own list, so each is collected by itself: a table that the key cannot
    read does not stop the others.
    """
    return [[table] for table in tables]


def reads(source: DltSource) -> set[str]:
    """Return the lists that dlt reads to fill the tables of `source`: one per table."""
    return set(source.selected_resources)


def source(path: Path, connection: Connection) -> DltSource:
    """Return the dlt source that the source file at `path` describes, for one tenant."""
    spec = yaml.safe_load(path.read_text(encoding="utf-8"))
    client = spec["client"]
    post = http_post(client, connection.secret)
    start = connection.since or START
    stored = selection.plan(spec, connection.select)

    @dlt.source(name=spec["name"])
    def tables() -> list[DltResource]:
        return [
            table_resource(client, table, post, start)
            for table in spec["resources"]
            if stored.stores(table["name"], table["name"])
        ]

    return tables()
