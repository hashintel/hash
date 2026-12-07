"""A vendor's schema, read from its live endpoint."""

import os

import requests
from graphql import GraphQLSchema, build_client_schema, get_introspection_query
from vendor import Vendor


def live_schema(vendor: Vendor) -> GraphQLSchema:
    """Return the schema that the vendor's endpoint describes itself with right now.

    The schema is asked for with the introspection query of the GraphQL specification. The key is
    sent when the vendor's key variable is set.
    """
    settings = vendor.settings
    key = os.environ.get(settings["key_variable"])
    headers = {"Authorization": settings["authorization"].replace("{key}", key)} if key else {}
    response = requests.post(
        settings["url"],
        json={"query": get_introspection_query(descriptions=False)},
        headers=headers,
        timeout=60,
    )
    response.raise_for_status()
    return build_client_schema(response.json()["data"])
