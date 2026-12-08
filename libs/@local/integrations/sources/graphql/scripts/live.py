"""A vendor's schema, read from its live endpoint."""

import os

import requests
from dlt.sources.rest_api.config_setup import create_auth
from graphql import GraphQLSchema, build_client_schema, get_introspection_query
from vendor import Vendor, shared


def live_schema(vendor: Vendor, secret_from: str | None = None) -> GraphQLSchema:
    """Return the schema that the vendor's endpoint describes itself with right now.

    The schema is asked for with the introspection query of the GraphQL specification. A key is
    sent when `secret_from` names an environment variable that holds one.
    """
    settings = vendor.settings
    key = os.environ.get(secret_from) if secret_from else None
    auth = create_auth(shared.auth_with(settings["auth"], key)) if key else None
    response = requests.post(
        settings["url"],
        json={"query": get_introspection_query(descriptions=False)},
        auth=auth,
        timeout=60,
    )
    response.raise_for_status()
    return build_client_schema(response.json()["data"])
