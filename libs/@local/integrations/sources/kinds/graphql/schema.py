"""A vendor's GraphQL schema: the copy in its folder, the live one, and how its types are read."""

import os
from pathlib import Path

import requests
from common import source_file
from common.vendor import Vendor
from dlt.sources.rest_api.config_setup import create_auth
from graphql import (
    GraphQLField,
    GraphQLList,
    GraphQLNamedType,
    GraphQLNonNull,
    GraphQLObjectType,
    GraphQLSchema,
    GraphQLType,
    Undefined,
    build_client_schema,
    build_schema,
    get_introspection_query,
    get_named_type,
)


def schema_path(vendor: Vendor) -> Path:
    """Return the path of the vendor's schema, as the pin step downloaded it."""
    return vendor.folder / "schema.graphql"


def pinned_schema(vendor: Vendor) -> GraphQLSchema:
    return build_schema(schema_path(vendor).read_text(), assume_valid=True)


def live_schema(vendor: Vendor, secret_from: str | None = None) -> GraphQLSchema:
    """Return the schema that the vendor's endpoint describes itself with right now.

    The schema is asked for with the introspection query of the GraphQL specification. A key is
    sent when `secret_from` names an environment variable that holds one.
    """
    settings = vendor.settings["connection"]
    key = os.environ.get(secret_from) if secret_from else None
    # The setting is dlt's own, as `vendor.yaml` holds it.
    held = source_file.auth_with(settings["auth"], key) if key else None
    auth = create_auth(held) if held else None  # ty: ignore[invalid-argument-type]
    response = requests.post(
        settings["url"],
        json={"query": get_introspection_query(descriptions=False)},
        auth=auth,
        timeout=60,
    )
    response.raise_for_status()
    return build_client_schema(response.json()["data"])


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


def fields_of(named: GraphQLNamedType | None) -> dict[str, GraphQLField]:
    """Return the fields of an object type of a schema, such as its query type."""
    if not isinstance(named, GraphQLObjectType):
        raise TypeError(f"{named} is no object type and has no fields")
    return named.fields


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
