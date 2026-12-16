"""Shrinks an answer of the Drive API before it is recorded for the cases.

The Drive that the cases are recorded from is a person's own. So a list keeps its first rows
only, every text is replaced and every number is set to 0. What stays as Drive gave it is what
a collection goes by: the kinds and types that Drive defines, the times, where a list goes on,
and the tokens of the change log.

An id is replaced by a hash of it, because the id of a file that is shared by link is enough to
open the file. The same id has the same hash in every answer, so rows still refer to each other.

The change log is not a list of `LISTS`, so an answer of it keeps every entry: a case is about
the files that the log names. An entry is its file's id, whether the file was removed, a time,
and the file, which loses its texts like any other.
"""

import re
from hashlib import sha256
from typing import Any

type Json = Any

# How many rows of a list are kept.
ROWS = 5
# The fields that hold the rows of a list.
LISTS = {"files", "drives", "permissions", "comments", "revisions", "accessProposals"}
# The fields that hold ids, each of which is replaced by its hash.
IDS = {
    "id", "fileId", "driveId", "permissionId", "proposalId", "targetId", "headRevisionId",
    "parents", "permissionIds",
}  # fmt: skip
# The id that Drive gives to the permission of everyone who has the link. It stays.
ANYONE = "anyoneWithLink"
# The fields whose values stay: values that Drive defines, where a list goes on, and the tokens
# that the change log is read from.
STAYS = {
    "kind", "mimeType", "role", "type", "spaces", "nextPageToken", "changeType",
    "startPageToken", "newStartPageToken",
}  # fmt: skip
# The fields whose names are a person's own. Their content is left out.
NAMED_BY_A_PERSON = {"properties", "appProperties"}
TIME = re.compile(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})")
TEXT = "text"


def hashed(identifier: str) -> str:
    """Return the hash that stands for an id, or the id itself if it is Drive's own."""
    if identifier == ANYONE:
        return identifier
    return sha256(identifier.encode()).hexdigest()[:32]


def without_content(value: Json, key: str | None = None) -> Json:
    """Return `value` with its ids hashed and its texts replaced.

    A text stays if it is a time or under a field of `STAYS`.
    """
    if isinstance(value, dict):
        if key in NAMED_BY_A_PERSON:
            return {}
        return {name: without_content(held, name) for name, held in value.items()}
    if isinstance(value, list):
        return [without_content(held, key) for held in value]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int | float):
        return 0
    if key in IDS:
        return hashed(value)
    return value if key in STAYS or TIME.fullmatch(value) else TEXT


def shrink(_path: str, answer: dict[str, Json]) -> Json:
    """Return the answer to a request as it is recorded: the first rows of its list, without content."""
    kept = {
        name: held[:ROWS] if name in LISTS and isinstance(held, list) else held
        for name, held in answer.items()
    }
    return without_content(kept)
