"""Slack's API description, built from the two files that Slack publishes for each method.

Slack has no OpenAPI file. For each method of its API it publishes a description, with the
parameters and the top level of the answer, in which an object is only named: the messages of a
channel are `message`. Its SDK for Java keeps an answer that the live API gave, with every value
replaced by a placeholder, and adds the fields of each new answer to it.

The description here takes the path, the parameters and the list from the first file, and the
fields of the named object from the second. A field's type is the type of its recorded value,
so nothing says whether a field can be null: every field can.
"""

import sys

import requests

type Json = dict[str, Json] | list[Json] | str | float | bool | None

DESCRIBED = "https://docs.slack.dev/reference/methods/{method}.json"
RECORDED = (
    "https://raw.githubusercontent.com/slackapi/java-slack-sdk/main"
    "/json-logs/samples/api/{method}.json"
)
TYPES = {str: "string", bool: "boolean", int: "integer", float: "number"}
# An object's fields are described, and the fields of the objects inside it. Below that an
# object is opaque: the blocks of a message nest far deeper, and a column never reads there.
DEEPEST = 2
NOT_FOUND = 404
# The methods that the Python of this folder reads, which no table names as its path.
READ_BY_PYTHON = ("/conversations.history", "/conversations.replies")


def published(address: str, method: str, what: str) -> dict[str, Json]:
    """Return the file that Slack publishes for `method` at `address`."""
    response = requests.get(address.format(method=method), timeout=120)
    if response.status_code == NOT_FOUND:
        sys.exit(f"Slack publishes no {what} for {method}")
    response.raise_for_status()
    return response.json()


def observed(value: Json, depth: int = 0) -> dict[str, Json]:
    """Return the schema that the recorded `value` shows, with its fields in the order of names."""
    if isinstance(value, dict):
        if depth == DEEPEST:
            return {"type": "object"}
        fields = {name: observed(value[name], depth + 1) for name in sorted(value)}
        return {"type": "object", "properties": fields}
    if isinstance(value, list):
        return {"type": "array", "items": observed(value[0], depth) if value else {}}
    return {"type": TYPES[type(value)]} if type(value) in TYPES else {}


def openapi(settings: dict[str, Json]) -> dict[str, Json]:
    """Return the description of the methods that `settings` names as tables, as an OpenAPI file."""
    paths: dict[str, Json] = {}
    schemas: dict[str, Json] = {}
    named = {table["path"] for table in settings["tables"].values() if "path" in table}
    for path in sorted(named.union(READ_BY_PYTHON)):
        method = path.removeprefix("/")
        described = published(DESCRIBED, method, "description")
        recorded = published(RECORDED, method, "recorded answer")
        # The list of a method is the array whose items the description names as an object,
        # and the recorded answer holds one such object under the same key.
        lists = {
            key: declared["items"]["schema"]
            for key, declared in described["output"]["properties"].items()
            if isinstance(declared.get("items", {}).get("schema"), str)
            and isinstance((recorded.get(key) or [None])[0], dict)
        }
        if len(lists) != 1:
            sys.exit(f"{method}: expected one list of named objects, found {sorted(lists)}")
        [(key, name)] = lists.items()
        # Two methods can return the same object, and its fields are those of both answers.
        fields = schemas.setdefault(name, {}) | observed(recorded[key][0])["properties"]
        schemas[name] = dict(sorted(fields.items()))
        row = {"$ref": f"#/components/schemas/{name}"}
        answer = {"type": "object", "properties": {key: {"type": "array", "items": row}}}
        parameters = [
            {"name": argument, "in": "query", "schema": {"type": declared.get("type")}}
            for argument, declared in sorted(described["args"]["properties"].items())
        ]
        paths[path] = {
            "get": {
                "parameters": parameters,
                "responses": {"200": {"content": {"application/json": {"schema": answer}}}},
            }
        }
    return {
        "openapi": "3.0.3",
        "info": {"title": "Slack Web API", "version": "recorded answers"},
        "paths": paths,
        "components": {
            "schemas": {
                name: {"type": "object", "properties": fields}
                for name, fields in sorted(schemas.items())
            }
        },
    }
