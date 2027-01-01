"""A vendor's API description: the copies in its folder, the live one, and how it is read."""

import json
from collections.abc import Iterator
from dataclasses import dataclass, replace
from pathlib import Path

import requests
from common.vendor import RefusedError, Vendor

# The types of a description whose values are plain: no object and no array.
PLAIN = {"string", "integer", "number", "boolean"}
# The type of a description that a value written in it has.
STATED = {
    str: "string",
    bool: "boolean",
    int: "integer",
    float: "number",
    dict: "object",
    list: "array",
}


def from_discovery(document: dict) -> dict:
    """Return a Google Discovery document in the shape of an OpenAPI description.

    Only what the scripts read is carried over: the `GET` methods with their parameters and the
    schema of their answer, and the schemas. Google returns the document's keys in another order
    on each download, so everything is put in the order of its names. A method's path is below
    the document's `servicePath`: Drive's `files` is `/drive/v3/files`.
    """
    prefix = "/" + document.get("servicePath", "")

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
                paths[prefix + method["path"]] = {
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
    """The dlt type: a scalar's type, `json`, or `reference` for an object with an identifier."""
    required: bool
    """Whether the property is always present and never null."""
    deprecated: bool
    schema: dict
    """The property's schema, with references followed."""
    component: str
    """The name of the schema the property refers to, or of its elements. Empty when inline."""
    untyped: bool
    """Whether a value can be plain although the description gives it no one type of `scalars`.

    Such a property has no column: a `json` column takes an object or an array, and no text.
    """


@dataclass(frozen=True)
class Description:
    """An OpenAPI description, or the part of one that a vendor's folder keeps."""

    spec: dict
    settings: dict

    def referenced(self, reference: str) -> dict:
        """Return the schema that `reference` names: `#/components/schemas/user`."""
        target: dict = self.spec
        for part in reference.split("/")[1:]:
            target = target[part]
        return target

    def follow(self, node: dict) -> tuple[dict, bool]:
        """Return the schema `node` stands for, and whether it can be null."""
        found, nullable, _ = self.followed(node)
        return found, nullable

    def followed(self, node: dict) -> tuple[dict, bool, str]:
        """Return the schema `node` stands for, whether it can be null, and the schema's name.

        OpenAPI 3.0 marks a schema that can be null with `nullable`. OpenAPI 3.1 names null as
        one of its types, or as one schema of a choice. A schema that lists null among its
        values can be null as well, whatever its type says.

        The name is that of the first schema `node` refers to on the way, and is empty for a
        schema that is written in place. `user`, `user` or null, and an `allOf` of `user` alone
        all have the name `user`. So does an `allOf` of `user` with properties of its own beside
        it, which stands for one object with the properties of both.
        """
        nullable = False
        name = ""
        while True:
            nullable = (
                nullable
                or bool(node.get("nullable"))
                or None in node.get("enum", [])
                or ("const" in node and node["const"] is None)
            )
            if "$ref" in node:
                name = name or node["$ref"].split("/")[-1]
                node = self.referenced(node["$ref"])
                continue
            if len(node.get("allOf", [])) == 1:
                part = node["allOf"][0]
                if node.keys() & {"properties", "required"}:
                    _, of_part, named = self.followed(part)
                    return self.combined(node), nullable or of_part, name or named
                node = part
                continue
            kinds = node.get("type")
            if isinstance(kinds, list):
                named = [kind for kind in kinds if kind != "null"]
                nullable = nullable or len(named) < len(kinds)
                # Several types that are not null leave the schema without a type of its own.
                node = {key: value for key, value in node.items() if key != "type"}
                if len(named) == 1:
                    node["type"] = named[0]
            without_null = False
            for key in ("oneOf", "anyOf"):
                choices = [
                    choice
                    for choice in node.get(key, [])
                    if self.follow(choice)[0].get("type") != "null"
                ]
                if len(choices) < len(node.get(key, [])):
                    without_null = True
                    node = {**node, key: choices}
            nullable = nullable or without_null
            left = [*node.get("oneOf", []), *node.get("anyOf", [])]
            if without_null and len(left) == 1:
                # A choice of one schema and null is that schema.
                node = left[0]
                continue
            return node, nullable, name

    def kinds(self, node: dict, seen: frozenset[str] = frozenset()) -> set[str]:
        """Return the types that the description gives the values of `node`, without null.

        A schema names them by `type`, by the values it lists, or by the schemas it is a choice
        or a combination of. The set is empty when the description names none.
        """
        while "$ref" in node:
            if node["$ref"] in seen:
                return set()
            seen |= {node["$ref"]}
            node = self.referenced(node["$ref"])
        if "type" in node:
            named = node["type"]
            return set(named if isinstance(named, list) else [named]) - {"null"}
        listed = [node["const"]] if "const" in node else node.get("enum", [])
        if listed:
            return {STATED[type(value)] for value in listed if value is not None}
        parts = [*node.get("allOf", []), *node.get("oneOf", []), *node.get("anyOf", [])]
        if parts:
            return set().union(*(self.kinds(part, seen) for part in parts))
        if "properties" in node or "additionalProperties" in node:
            return {"object"}
        return {"array"} if "items" in node else set()

    def combined(self, schema: dict) -> dict:
        """Return `schema` as one object where it is an `allOf` of parts or a choice of objects.

        An item has the properties of every part of an `allOf`. Of a choice it has the properties
        of one object, so a property is required only where every object requires it, and a
        property that two objects give different types is a choice of the two here. Any other
        schema is returned as it is.
        """
        parts = [self.combined(self.follow(part)[0]) for part in schema.get("allOf", [])]
        choices = (*schema.get("oneOf", []), *schema.get("anyOf", []))
        objects = [
            found
            for found in (self.combined(self.follow(choice)[0]) for choice in choices)
            if "properties" in found
        ]
        if not parts and not objects:
            return schema
        properties = dict(schema.get("properties", {}))
        required = set(schema.get("required", []))
        for part in parts:
            properties |= part.get("properties", {})
            required |= set(part.get("required", []))
        for found in objects:
            for name, declared in found["properties"].items():
                known = properties.setdefault(name, declared)
                (was, was_nullable), (now, nullable) = self.follow(known), self.follow(declared)
                if was.get("type") != now.get("type"):
                    properties[name] = {"anyOf": [known, declared]}
                elif nullable and not was_nullable:
                    # A property that one object lets be null can be null.
                    properties[name] = {"anyOf": [known, {"type": "null"}]}
        if objects:
            required |= set.intersection(*(set(found.get("required", [])) for found in objects))
        return {"type": "object", "properties": properties, "required": sorted(required)}

    def named_parts(self, name: str, field: str) -> tuple[list[str], bool]:
        """Return the property that each object of the choice `name` holds its own part in.

        Each object fixes `field` to one value and has a property of that name: a block of the
        type `paragraph` has `paragraph`. The second value says whether every object requires
        its part. Raises `RefusedError` for an object that does not fit.
        """
        choice = self.follow({"$ref": f"#/components/schemas/{name}"})[0]
        parts, required = [], True
        for declared in (*choice.get("oneOf", []), *choice.get("anyOf", [])):
            found = self.combined(self.follow(declared)[0])
            fixed = self.follow(found.get("properties", {}).get(field, {}))[0]
            values = [fixed["const"]] if "const" in fixed else fixed.get("enum", [])
            if len(values) != 1 or values[0] not in found["properties"]:
                raise RefusedError(f"an object of {name} has no part that its `{field}` names")
            parts.append(values[0])
            required = required and values[0] in found.get("required", [])
        if not parts:
            raise RefusedError(f"{name} is no choice of objects")
        return parts, required

    def component(self, name: str) -> dict:
        if name not in self.spec.get("components", {}).get("schemas", {}):
            raise RefusedError(f"the description has no schema {name}")
        return self.combined(self.follow({"$ref": f"#/components/schemas/{name}"})[0])

    def listed(self, operation: dict) -> tuple[dict, str | None] | None:
        """Return the item schema and the selector of the list that `operation` returns.

        A list is an array, or an object that wraps one array beside a count. The selector names
        the array in the object, and is None for a plain array. Returns None when the operation
        returns no list.
        """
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
                return None
            selector = arrays[0]
            schema, _ = self.follow(properties[selector])
        if schema.get("type") != "array":
            return None
        return schema.get("items", {}), selector

    def lists(self) -> Iterator[tuple[str, dict, dict, str | None]]:
        """Yield the path, the parameters, the item schema and the selector of every `GET` list."""
        for path, entry in self.spec["paths"].items():
            operation = entry.get("get")
            found = self.listed(operation) if operation else None
            if found is None:
                continue
            items, selector = found
            declared = [*entry.get("parameters", []), *operation.get("parameters", [])]
            parameters = {found["name"]: found for found in (self.follow(p)[0] for p in declared)}
            yield path, parameters, items, selector

    def read(self, path: str) -> dict:
        """Return the `GET` operation at `path`."""
        operation = self.spec["paths"].get(path, {}).get("get")
        if operation is None:
            raise RefusedError(f"the description has nothing that a GET to {path} returns")
        return operation

    def posted(self, path: str) -> tuple[str, dict, str | None]:
        """Return the name and the schema of the items of the list a `POST` to `path` returns.

        The third value is the list's selector.
        """
        found = self.listed(self.spec["paths"].get(path, {}).get("post", {}))
        if found is None:
            raise RefusedError(f"the description has no list that a POST to {path} returns")
        items, selector = found
        name = items.get("$ref", "").split("/")[-1] or path
        return name, self.combined(self.follow(items)[0]), selector

    def item(self, path: str) -> tuple[str, dict]:
        """Return the name and the schema of the items of the list at `path`."""
        for found, _, items, _ in self.lists():
            if found == path:
                name = items.get("$ref", "").split("/")[-1] or path
                return name, self.combined(self.follow(items)[0])
        raise RefusedError(f"the description has no list at {path}")

    def single(self, path: str) -> tuple[str, dict]:
        """Return the name and the schema of the object that the `GET` at `path` returns."""
        answer, _ = self.follow(self.read(path)["responses"]["200"])
        declared = answer["content"]["application/json"]["schema"]
        name = declared.get("$ref", "").split("/")[-1] or path
        return name, self.combined(self.follow(declared)[0])

    def element(self, schema: dict) -> dict:
        """Return the schema to read a property from: an array's items, or the objects of a choice."""
        if schema.get("type") == "array":
            schema, _ = self.follow(schema.get("items", {}))
        return self.combined(schema)

    def property_of(self, schema: dict, name: str) -> Property | None:
        """Return what `schema` says about its property `name`, or None when it has none."""
        declared = schema.get("properties", {}).get(name)
        if declared is None:
            return None
        resolved, nullable, named = self.followed(declared)
        kind = resolved.get("type")
        formats = self.settings.get("formats", {})
        untyped = False
        if kind == "string" and resolved.get("format") in formats:
            data_type = formats[resolved["format"]]
        elif kind in self.settings["scalars"]:
            data_type = self.settings["scalars"][kind]
        elif self.settings["identifier"] in resolved.get("properties", {}):
            data_type = "reference"
        else:
            data_type = "json"
            untyped = bool(self.kinds(declared) & PLAIN)
        elements = resolved.get("items", {}) if kind == "array" else {}
        return Property(
            data_type=data_type,
            required=name in schema.get("required", []) and not nullable,
            deprecated=bool(declared.get("deprecated") or resolved.get("deprecated")),
            schema=resolved,
            component=named or self.followed(elements)[2],
            untyped=untyped,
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
        # A path has a first step, so a property was found.
        return replace(found, required=required)  # ty: ignore[invalid-argument-type]

    def kept_for(self, lists: list[tuple[str, str]], components: list[str]) -> dict:
        """Return the part of the description that `lists` and `components` need.

        A list is named by its path and the method it is read with.
        """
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

        for path, method in lists:
            entry = self.spec["paths"][path]
            operation = entry[method]
            of_path = kept["paths"].setdefault(path, {"parameters": entry.get("parameters", [])})
            of_path[method] = {
                "parameters": operation.get("parameters", []),
                "responses": {"200": operation["responses"]["200"]},
            }
            keep(of_path)
        for name in components:
            keep({"$ref": f"#/components/schemas/{name}"})
        return kept


def reading(vendor: Vendor) -> dict:
    """Return the settings of `vendor.yaml` that say how the vendor's description is read."""
    return vendor.settings["description"]


def description_path(vendor: Vendor) -> Path:
    """Return the path of the part of the description that the tables of `vendor.yaml` need."""
    return vendor.folder / "description.json"


def whole_path(vendor: Vendor) -> Path:
    """Return the path of the whole description, as the pin step downloaded it. Git ignores it."""
    return vendor.folder / "description.whole.json"


def pinned(vendor: Vendor) -> Description:
    return Description(json.loads(description_path(vendor).read_text()), reading(vendor))


def whole(vendor: Vendor) -> Description:
    """Return the whole description that the pin step downloaded last."""
    path = whole_path(vendor)
    if not path.exists():
        raise RefusedError(f"{path.name} is not in the folder: run the pin step")
    return Description(json.loads(path.read_text()), reading(vendor))


def live(vendor: Vendor) -> Description:
    """Return the description that the vendor publishes right now."""
    if "python" in reading(vendor):
        # The vendor publishes no description in one file, and its own function builds one.
        build = vendor.function(reading(vendor)["python"])
        return Description(build(vendor.settings), reading(vendor))
    response = requests.get(reading(vendor)["url"], timeout=120)
    response.raise_for_status()
    document = response.json()
    if reading(vendor).get("format") == "discovery":
        document = from_discovery(document)
    return Description(document, reading(vendor))


def table_lists(vendor: Vendor) -> list[tuple[str, str]]:
    """Return the path and the method of each list that `vendor.yaml` names as a table."""
    return [
        (table["path"], table.get("method", "GET").lower())
        for table in vendor.settings["tables"].values()
        if "path" in table
    ]


def table_components(vendor: Vendor) -> list[str]:
    """Return the schemas that describe the tables without a list of their own."""
    tables = vendor.settings["tables"].values()
    return sorted({
        name for table in tables for name in [table.get("item"), *table.get("embedded", [])] if name
    })
