"""The messages of a Slack channel, read from the position that the last collection reached.

Slack cannot be asked which messages changed. So each channel has a position of its own, the
time of the newest message that was read, and a collection reads what is newer. It also reads
the last days again: a reply, an edit or a reaction shows on a message that is already held,
and a deleted message is no longer returned. A channel without a position is read in full.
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

    def of_channel(channel: dict[str, Json]) -> Iterator[dict[str, Json]]:
        # The bot reads the messages of a channel only when it is a member of it.
        if not channel.get("is_member"):
            return
        newest = dlt.current.resource_state().setdefault("newest", {})
        position = newest.get(channel["id"])
        # Slack takes `0` for the start of the channel, and refuses `0.000000`.
        oldest = f"{min(float(position), time.time() - READ_AGAIN):.6f}" if position else "0"
        for page in slack.paginate(
            "/conversations.history",
            params={"channel": channel["id"], "oldest": oldest, "limit": PAGE},
            data_selector="messages",
            hooks={"response": [refused]},
        ):
            for message in page:
                # A time is a string of a fixed length, so the later one is the greater one.
                position = max(position or "", message["ts"])
                yield message
        if position:
            newest[channel["id"]] = position

    return of_channel
