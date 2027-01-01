"""Shrinks an answer of Linear's API before it is recorded for the cases.

The workspace that the cases are recorded from was not made for them. So an answer keeps its
first rows only, every text is replaced and every number is set to 0. What stays as Linear gave
it is what a collection goes by: the ids, the times, and whether a list goes on and from where.
"""

import re
from typing import Any

type Json = Any

# How many rows of an answer are kept.
ROWS = 5
# The field that says where the next part of a list starts. Its value stays.
NEXT = "endCursor"
IDENTIFIER = re.compile(r"[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}")
TIME = re.compile(r"\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?Z)?")
TEXT = "text"


def without_content(value: Json, key: str | None = None) -> Json:
    """Return `value` with every text replaced that is no id and no time, and every number 0."""
    if isinstance(value, dict):
        return {name: without_content(held, name) for name, held in value.items()}
    if isinstance(value, list):
        return [without_content(held, key) for held in value]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int | float):
        return 0
    if key == NEXT or IDENTIFIER.fullmatch(value) or TIME.fullmatch(value):
        return value
    return TEXT


def shrink(_path: str, answer: dict[str, Json]) -> Json:
    """Return the answer to a query as it is recorded: the first rows of its list, without content.

    Of an answer with errors only the errors are kept, so that the collection that records fails
    on it and no content of its rows is stored.
    """
    if answer.get("errors"):
        return {"data": None, "errors": answer["errors"]}
    lists = answer.get("data")
    if not isinstance(lists, dict):
        return answer
    kept = {}
    for name, page in lists.items():
        kept[name] = {
            "nodes": without_content(page["nodes"][:ROWS]),
            "pageInfo": without_content(page["pageInfo"]),
        }
    return {"data": kept}
