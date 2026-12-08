"""A vendor's folder and its API description: what the REST scripts read and write."""

import json
import sys
from collections.abc import Iterator
from dataclasses import dataclass, replace
from pathlib import Path

import requests
import yaml

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import shared

REST = Path(__file__).resolve().parents[1]


def from_discovery(document: dict) -> dict:
    """Return a Google Discovery document in the shape of an OpenAPI description.

    Only what the scripts read is carried over: the `GET` methods with their parameters and the
    schema of their answer, and the schemas. Google returns the document's keys in another order
    on each download, so everything is put in the order of its names.
    """

    def schema(node: object) -> object:
        if isinstance(node, list):
            return [schema(child) for child in node]
        if not isinstance(node, dict):
            return node
        converted = {key: schema(node[key]) for key in sorted(node)}
        if isinstance(node.get("$ref"), str):
            converted["$ref"] = f"#/components/schemas/{node['$ref']}"
        return converted

    paths: dict = {}

    def methods(resources: dict) -> None:
        for resource in resources.values():
            for method in resource.get("methods", {}).values():
                if method["httpMethod"] != "GET" or "response" not in method:
                    continue
                parameters = [
                    {"name": name, "in": found["location"], "schema": {"type": found.get("type")}}
                    for name, found in sorted(method.get("parameters", {}).items())
                ]
                answer = {"content": {"application/json": {"schema": schema(method["response"])}}}
                paths["/" + method["path"]] = {
                    "get": {"parameters": parameters, "responses": {"200": answer}}
                }
            methods(resource.get("resources", {}))

    methods(document.get("resources", {}))
    return {
        "openapi": "3.0.3",
        "info": {"title": document.get("title", ""), "version": document.get("revision", "")},
        "paths": dict(sorted(paths.items())),
        "components": {"schemas": schema(document.get("schemas", {}))},
    }


@dataclass(frozen=True)
class Property:
    """What a description says about one property of an item."""

    data_type: str
    """The dlt type: a scalar's type, `json`, or `reference` for an object with an id."""
    required: bool
    """Whether the property is always present and never null."""
    deprecated: bool
    schema: dict
    """The property's schema, with references followed."""
    component: str
    """The name of the schema the property refers to, or of its elements. Empty when inline."""


@dataclass(frozen=True)
class Description:
    """An OpenAPI description, or the part of one that a vendor's folder keeps."""

    spec: dict
    settings: dict

    def follow(self, node: dict) -> tuple[dict, bool]:
        """Return the schema `node` stands for, and whether it can be null."""
        nullable = False
        while True:
            nullable = nullable or bool(node.get("nullable"))
            if "$ref" in node:
                target: dict = self.spec
                for part in node["$ref"].split("/")[1:]:
                    target = target[part]
                node = target
            elif len(node.get("allOf", [])) == 1:
                node = node["allOf"][0]
            else:
                return node, nullable

    def component(self, name: str) -> dict:
        return self.follow({"$ref": f"#/components/schemas/{name}"})[0]

    def lists(self) -> Iterator[tuple[str, dict, dict, str | None]]:
        """Yield the path, the parameters, the item schema and the selector of every list.

        A list is a `GET` that returns an array, or an object that wraps one array beside a
        count. The selector names the array in the object, and is None for a plain array.
        """
        for path, entry in self.spec["paths"].items():
            operation = entry.get("get")
            if operation is None:
                continue
            answer, _ = self.follow(operation.get("responses", {}).get("200", {}))
            content = answer.get("content", {}).get("application/json", {})
            schema, _ = self.follow(content.get("schema", {}))
            selector = None
            properties = schema.get("properties", {})
            count = self.settings.get("wrapped_count")
            wrapped = self.settings.get("wrapped") == "any" or count in properties
            if schema.get("type") == "object" and wrapped:
                arrays = [
                    name
                    for name, declared in properties.items()
                    if self.follow(declared)[0].get("type") == "array"
                ]
                if len(arrays) != 1:
                    continue
                selector = arrays[0]
                schema, _ = self.follow(properties[selector])
            if schema.get("type") != "array":
                continue
            declared = [*entry.get("parameters", []), *operation.get("parameters", [])]
            parameters = {found["name"]: found for found in (self.follow(p)[0] for p in declared)}
            yield path, parameters, schema.get("items", {}), selector

    def item(self, path: str) -> tuple[str, dict]:
        """Return the name and the schema of the items of the list at `path`."""
        for found, _, items, _ in self.lists():
            if found == path:
                name = items.get("$ref", "").split("/")[-1] or path
                return name, self.follow(items)[0]
        raise KeyError(f"the description has no list at {path}")

    def single(self, path: str) -> tuple[str, dict]:
        """Return the name and the schema of the object that the `GET` at `path` returns."""
        operation = self.spec["paths"][path]["get"]
        answer, _ = self.follow(operation["responses"]["200"])
        declared = answer["content"]["application/json"]["schema"]
        return declared.get("$ref", "").split("/")[-1] or path, self.follow(declared)[0]

    def element(self, schema: dict) -> dict:
        """Return the schema to read a property from: an array's items, or the object of a choice."""
        if schema.get("type") == "array":
            schema, _ = self.follow(schema.get("items", {}))
        for choice in (*schema.get("oneOf", []), *schema.get("anyOf", [])):
            followed, _ = self.follow(choice)
            if "properties" in followed:
                return followed
        return schema

    def property_of(self, schema: dict, name: str) -> Property | None:
        """Return what `schema` says about its property `name`, or None when it has none."""
        declared = schema.get("properties", {}).get(name)
        if declared is None:
            return None
        resolved, nullable = self.follow(declared)
        kind = resolved.get("type")
        if kind == "string" and resolved.get("format") == "date-time":
            data_type = "timestamp"
        elif kind in self.settings["scalars"]:
            data_type = self.settings["scalars"][kind]
        elif "id" in resolved.get("properties", {}):
            data_type = "reference"
        else:
            data_type = "json"
        reference = declared.get("$ref") or declared.get("items", {}).get("$ref", "")
        return Property(
            data_type=data_type,
            required=name in schema.get("required", []) and not nullable,
            deprecated=bool(declared.get("deprecated") or resolved.get("deprecated")),
            schema=resolved,
            component=reference.split("/")[-1],
        )

    def walk(self, schema: dict, path: list[str]) -> Property | str:
        """Return the property at `path` below `schema`, or the name of the step that is missing."""
        required = True
        found = None
        for name in path:
            found = self.property_of(self.element(schema), name)
            if found is None:
                return name
            required = required and found.required
            schema = found.schema
        return replace(found, required=required)

    def kept_for(self, paths: list[str], components: list[str]) -> dict:
        """Return the part of the description that the lists at `paths` and `components` need."""
        kept: dict = {
            "openapi": self.spec["openapi"],
            "info": self.spec["info"],
            "paths": {},
            "components": {},
        }

        def keep(node: object) -> None:
            if isinstance(node, list):
                for child in node:
                    keep(child)
            elif isinstance(node, dict):
                reference = node.get("$ref")
                if isinstance(reference, str):
                    _, _, kind, name = reference.split("/")
                    if name not in kept["components"].setdefault(kind, {}):
                        kept["components"][kind][name] = self.spec["components"][kind][name]
                        keep(kept["components"][kind][name])
                for child in node.values():
                    keep(child)

        for path in paths:
            entry = self.spec["paths"][path]
            operation = entry["get"]
            kept["paths"][path] = {
                "parameters": entry.get("parameters", []),
                "get": {
                    "parameters": operation.get("parameters", []),
                    "responses": {"200": operation["responses"]["200"]},
                },
            }
            keep(kept["paths"][path])
        for name in components:
            keep({"$ref": f"#/components/schemas/{name}"})
        return kept


@dataclass(frozen=True)
class Vendor:
    """A vendor with a REST API, such as `github`."""

    folder: Path
    settings: dict

    @classmethod
    def load(cls, name: str) -> Vendor:
        folder = REST / name
        return cls(folder=folder, settings=yaml.safe_load((folder / "vendor.yaml").read_text()))

    @property
    def description_path(self) -> Path:
        """The part of the vendor's API description that the collected tables need."""
        return self.folder / "description.json"

    @property
    def inventory_path(self) -> Path:
        """Every list of the vendor's API description."""
        return self.folder / "inventory.json"

    def source_path(self, version: int | None = None) -> Path:
        return shared.source_path(self.folder, version)

    def description(self) -> Description:
        return Description(json.loads(self.description_path.read_text()), self.settings)

    def live_description(self) -> Description:
        """Return the description that the vendor publishes right now."""
        response = requests.get(self.settings["description_url"], timeout=120)
        response.raise_for_status()
        document = response.json()
        if self.settings.get("description_format") == "discovery":
            document = from_discovery(document)
        return Description(document, self.settings)

    def table_paths(self) -> list[str]:
        """The paths of the lists that are collected."""
        return [table["path"] for table in self.settings["tables"].values() if "path" in table]

    def table_components(self) -> list[str]:
        """The schemas that the tables without a list of their own are described by."""
        tables = self.settings["tables"].values()
        return sorted({
            name
            for table in tables
            for name in [table.get("item"), *table.get("embedded", [])]
            if name
        })
