"""The messages of a Slack channel, read from the position that the last collection reached.

Slack cannot be asked which messages changed. So each channel has a position of its own, the
time of the newest message or reply that was read, and a collection reads what is newer. It also
reads the last days again: a reply, an edit or a reaction shows on a message that is already
held, and a deleted message is no longer returned. A channel without a position is read in full.

A reply is not in the history of its channel. It is read with the thread of its message, and a
thread is read when the message says that its latest reply is newer than the position.
"""

import time
from collections.abc import Callable, Iterator, Mapping

import dlt
from dlt.sources.helpers.requests import Response
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.helpers.rest_client.paginators import JSONResponseCursorPaginator
from dlt.sources.rest_api.config_setup import create_auth

type Json = dict[str, Json] | list[Json] | str | float | bool | None

# The most messages that Slack returns for one request.
PAGE = 999
# How far back a collection reads again, in seconds: 30 days.
READ_AGAIN = 30 * 24 * 60 * 60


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
        newest = dlt.current.resource_state().setdefault("newest", {})
        # A time is a string of a fixed length, so the later one is the greater one.
        reached = newest.get(channel["id"], "")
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
                    yield row
        if times:
            newest[channel["id"]] = max(reached, *times)

    return of_channel
