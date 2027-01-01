"""The messages of a Slack channel, read from the position that the last collection reached.

Slack cannot be asked which messages changed. So each channel has a position of its own, the
time at which its last collection began, and a collection reads what is newer. It also reads the
last days again: a reply, an edit or a reaction shows on a message that is already held, and a
deleted message is no longer returned. A channel without a position is read in full.

A reply is not in the history of its channel. It is read with the thread of its message, and a
thread is read when the message says that its latest reply is newer than the position.

The position is the time the collection began, and not the time of the newest row it read. A
channel is read in many requests: its history, and then one thread after the other. A reply that
arrives in a thread after the history was read is not read by that collection, and a later
thread can give a row that is newer than it. A position at that row would tell the next
collection that the thread has nothing new. Nothing that a collection missed is older than its
start, so a thread that got a reply while its channel was read is read again by the next one.
"""

import time
from collections.abc import Callable, Iterator, Mapping
from typing import Any

import dlt
from dlt.sources.helpers.requests import Response
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.helpers.rest_client.paginators import JSONResponseCursorPaginator
from dlt.sources.rest_api.config_setup import create_auth

type Json = Any

# The most messages that Slack returns for one request.
PAGE = 999
# How far back a collection reads again, in seconds: 30 days.
READ_AGAIN = 30 * 24 * 60 * 60
# How far before its start a collection sets the position, in seconds: this clock and Slack's
# can differ.
CLOCK_DIFFERENCE = 60


# The kinds of block that hold no written text, and the kinds of object that hold a piece of it.
WITHOUT_TEXT = {"image", "actions", "divider"}
TEXT = {"mrkdwn", "plain_text"}


def text_of(blocks: Json) -> str:
    """Return the written text of a message's blocks, a line for each piece.

    An app can post a message as blocks alone, and Slack then gives it an empty `text`. Pictures
    and buttons are left out. The block of a typed message is not read: such a message has its
    `text`.
    """
    lines: list[str] = []

    def read(part: Json) -> None:
        if isinstance(part, list):
            for item in part:
                read(item)
        elif isinstance(part, dict) and part.get("type") not in WITHOUT_TEXT:
            if part.get("type") in TEXT:
                lines.append(str(part.get("text", "")).strip())
            for key, value in part.items():
                if key != "accessory":
                    read(value)

    read(blocks)
    return "\n".join(line for line in lines if line)


def refused(response: Response, *_arguments: object, **_options: object) -> None:
    """Fail when Slack refuses a request, which it says in an answer with the status 200."""
    response.raise_for_status()
    answer = response.json()
    if not answer.get("ok"):
        raise RuntimeError(f"Slack refused {response.request.path_url}: {answer.get('error')}")


def messages(client: Mapping[str, Json]) -> Callable[[dict[str, Json]], Iterator[dict[str, Json]]]:
    """Return the function that yields the messages to read of one channel."""
    slack = RESTClient(
        base_url=str(client["base_url"]),
        auth=create_auth(client["auth"]) if "auth" in client else None,
        paginator=JSONResponseCursorPaginator(
            cursor_path="response_metadata.next_cursor", cursor_param="cursor"
        ),
        # The session that sends a request again, when `vendor.yaml` names answers as `throttled`.
        session=client["session"],
    )

    def read(method: str, **params: str) -> Iterator[dict[str, Json]]:
        pages = slack.paginate(
            method,
            params={**params, "limit": PAGE},
            data_selector="messages",
            hooks={"response": [refused]},
        )
        for page in pages:
            yield from page

    def of_channel(channel: dict[str, Json]) -> Iterator[dict[str, Json]]:
        # The bot reads the messages of a channel only when it is a member of it.
        if not channel.get("is_member"):
            return
        positions = dlt.current.resource_state().setdefault("positions", {})
        # A time is a string of a fixed length, so the later one is the greater one.
        reached = positions.get(channel["id"], "")
        began = f"{time.time() - CLOCK_DIFFERENCE:.6f}"
        # Slack takes `0` for the start of the channel, and refuses `0.000000`.
        oldest = f"{min(float(reached), time.time() - READ_AGAIN):.6f}" if reached else "0"
        # A reply that was also sent to the channel is in the channel's history and in its thread.
        times: set[str] = set()
        for message in read("/conversations.history", channel=channel["id"], oldest=oldest):
            found = [message]
            if message.get("latest_reply", "") > reached:
                # The thread has a reply that no collection has read. Its first row is the message.
                thread = read("/conversations.replies", channel=channel["id"], ts=message["ts"])
                found += list(thread)[1:]
            for row in found:
                if row["ts"] not in times:
                    times.add(row["ts"])
                    if not row.get("text"):
                        row["text"] = text_of(row.get("blocks"))
                    yield row
        positions[channel["id"]] = began

    return of_channel
