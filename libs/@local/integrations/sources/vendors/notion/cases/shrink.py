"""Shrinks an answer of Notion's API before it is recorded for the cases.

The workspace that the cases are recorded from was not made for them. So only a few of its
pages are kept, each for what its blocks show, and every text is replaced. What stays as Notion
gave it is what a collection goes by: the ids, the types, the times, which block has children,
and how a list is cut into answers.
"""

import re
from typing import Any

type Json = Any

SEARCH = "/v1/search"
# The pages that search keeps. Every other page of the workspace is left out of its answers.
PAGES = {
    # A row of a database with 10 blocks, three levels deep, one of them a database.
    "237689d2-84a6-8027-839b-c682f153cbba",
    # A page with a block that stands for a page of its own, and that page.
    "21f689d2-84a6-801c-a30b-c1d5594fd2e8",
    "21f689d2-84a6-8021-8c6e-d29f757d408b",
    # A page with 118 blocks, more than one answer holds.
    "302689d2-84a6-8017-beb9-f53057ab87fd",
    # A page that Notion manages itself, whose comments it refuses.
    "1a8689d2-84a6-8302-bf77-015331052e7f",
    # The page with a comment.
    "239689d2-84a6-80f9-9d96-e9a00930b70c",
}
# The data sources that search keeps, each with a database of its own.
DATA_SOURCES = {
    "1bd689d2-84a6-8029-a608-000b076154f6",
    "20f689d2-84a6-8027-bcf5-000b18045c32",
}
# The fields whose text says what an object is. Their values stay.
NAMES_A_KIND = {"object", "type"}
# The fields that a collection goes by. Their values stay outside the properties of a page.
NAVIGATES = {"id", "next_cursor"}
IDENTIFIER = re.compile(r"[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}")
TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})")
TEXT = "text"


def without_text(value: Json, key: str | None = None, *, of_a_person: bool = False) -> Json:
    """Return `value` with every text replaced that does not say what an object is.

    The properties of a page are a person's own columns. Their names are replaced as well, and
    below them a number, a time and an id are a person's too.
    """
    if isinstance(value, dict):
        if key == "properties":
            return {
                f"property {number}": without_text(held, of_a_person=True)
                for number, held in enumerate(value.values())
            }
        return {
            name: without_text(held, name, of_a_person=of_a_person) for name, held in value.items()
        }
    if isinstance(value, list):
        return [without_text(held, key, of_a_person=of_a_person) for held in value]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int | float):
        return 0 if of_a_person else value
    if key in NAMES_A_KIND:
        return value
    if of_a_person:
        return TEXT
    if key in NAVIGATES or IDENTIFIER.fullmatch(value) or TIME.fullmatch(value):
        return value
    return TEXT


def shrink(path: str, answer: dict[str, Json]) -> Json:
    """Return the answer to the request at `path` as it is recorded."""
    if path == SEARCH:
        answer = {
            **answer,
            "results": [item for item in answer["results"] if item["id"] in PAGES | DATA_SOURCES],
        }
    return without_text(answer)
