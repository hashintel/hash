"""Shrinks an answer of Gmail's API before it is recorded for the cases.

The mailbox that the cases are recorded from is a person's own. So a list of messages keeps its
first ids only, a message keeps the headers that have a column and no other, every text is
replaced and every number is set to 0. What stays as Gmail gave it is what a collection goes
by: the ids of messages, threads and labels, the positions of the history, and where a list
goes on.
"""

from typing import Any

type Json = Any

# How many ids of a list of messages are kept.
MESSAGES = 5
# The fields whose values stay: ids, positions of the history, and where a list goes on.
STAYS = {"id", "threadId", "labelIds", "historyId", "nextPageToken"}
# The headers of a message that have a column. Every other header is left out.
HEADERS = {
    "subject", "from", "sender", "reply-to", "to", "cc", "bcc", "date", "message-id",
    "in-reply-to", "references",
}  # fmt: skip
TEXT = "text"


def without_content(value: Json, key: str | None = None) -> Json:
    """Return `value` with every text replaced that is not under a field of `STAYS`, and every number 0."""
    if isinstance(value, dict):
        return {name: without_content(held, name) for name, held in value.items()}
    if isinstance(value, list):
        if key == "headers":
            # A header is a name and a value. The name of a header with a column stays.
            return [
                {"name": header["name"], "value": TEXT}
                for header in value
                if isinstance(header, dict) and str(header.get("name")).lower() in HEADERS
            ]
        return [without_content(held, key) for held in value]
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, int | float):
        return 0
    return value if key in STAYS else TEXT


def shrink(_path: str, answer: dict[str, Json]) -> Json:
    """Return the answer to a request as it is recorded."""
    if isinstance(answer.get("messages"), list):
        answer = {**answer, "messages": answer["messages"][:MESSAGES]}
    return without_content(answer)
