"""A vendor's folder: its settings and the files the scripts read and write."""

import sys
from dataclasses import dataclass
from pathlib import Path

import yaml
from graphql import (
    GraphQLField,
    GraphQLList,
    GraphQLNamedType,
    GraphQLNonNull,
    GraphQLObjectType,
    GraphQLSchema,
    GraphQLType,
    Undefined,
    build_schema,
    get_named_type,
)

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import shared

GRAPHQL = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Vendor:
    """A vendor with a GraphQL API, such as `linear`."""

    folder: Path
    settings: dict

    @classmethod
    def load(cls, name: str) -> Vendor:
        folder = GRAPHQL / name
        return cls(folder=folder, settings=yaml.safe_load((folder / "vendor.yaml").read_text()))

    @property
    def schema_path(self) -> Path:
        """The vendor's schema, as `pin_schema.py` downloaded it."""
        return self.folder / "schema.graphql"

    @property
    def inventory_path(self) -> Path:
        """Every entity type of the schema and how it is reached."""
        return self.folder / "inventory.json"

    def source_path(self, version: int | None = None) -> Path:
        return shared.source_path(self.folder, version)

    def schema(self) -> GraphQLSchema:
        return build_schema(self.schema_path.read_text(), assume_valid=True)


def entity_types(schema: GraphQLSchema) -> list[str]:
    """Return the names of the types with an identity: those that implement `Node`."""
    node = schema.type_map["Node"]
    return sorted(
        named.name
        for named in schema.type_map.values()
        if isinstance(named, GraphQLObjectType)
        and node in named.interfaces
        and named is not schema.query_type
    )


def is_connection(named: GraphQLNamedType) -> bool:
    """Whether `named` is a page of a list, with `nodes` and `pageInfo`."""
    return named.name.endswith("Connection") and "nodes" in getattr(named, "fields", {})


def shape(field_type: GraphQLType) -> tuple[GraphQLNamedType, bool, bool]:
    """Return a field's named type, whether it is never null, and whether it is a list."""
    required = isinstance(field_type, GraphQLNonNull)
    inner = field_type.of_type if isinstance(field_type, GraphQLNonNull) else field_type
    return get_named_type(field_type), required, isinstance(inner, GraphQLList)


def needs_arguments(field: GraphQLField) -> bool:
    """Whether `field` can only be read with an argument given."""
    return any(
        isinstance(argument.type, GraphQLNonNull) and argument.default_value is Undefined
        for argument in field.args.values()
    )
