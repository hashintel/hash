"""The lists of the example vendor that code fills.

They show how `vendor.yaml` names a Python function, and what the shared code expects of one.
They yield nothing: the example vendor has no API to ask.
"""

from collections.abc import Callable, Iterator, Mapping
from typing import Any

import dlt
from dlt.extract import DltResource

type Json = Any


def changed_fines(
    name: str, _client: Mapping[str, Json], _values: Mapping[str, str], _since: str | None
) -> DltResource:
    """Return the dlt resource `name` that yields the fines to read again, each with its `id`."""

    @dlt.resource(name=name, selected=False)
    def fines() -> Iterator[list[dict[str, Json]]]:
        yield from ()

    return fines


def shelves(_client: Mapping[str, Json]) -> Callable[[dict[str, Json]], Iterator[dict[str, Json]]]:
    """Return the function that yields the shelves of one branch, each with its `position`."""

    def of_branch(_branch: dict[str, Json]) -> Iterator[dict[str, Json]]:
        yield from ()

    return of_branch


def keywords(_client: Mapping[str, Json]) -> Callable[[dict[str, Json]], Iterator[dict[str, Json]]]:
    """Return the function that yields the keywords of one book, each with its `position`."""

    def of_book(_book: dict[str, Json]) -> Iterator[dict[str, Json]]:
        yield from ()

    return of_book
