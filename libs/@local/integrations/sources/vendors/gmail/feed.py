"""The changed messages of a mailbox, and the people that the headers of a message name.

Gmail keeps a list of the changes of a mailbox, its history, which is read from a position. The
first collection reads the id of every message and remembers the position the mailbox was at.
Each later collection reads the history from the remembered position. Gmail keeps the history
for a limited time: when the position is older, it answers with 404, and every id is read again.
The ids say which messages exist and not which are gone, so a collection that reads them again
warns that what was deleted since the position stays.

Gmail has no list of the people who write to each other. It gives the sender and the recipients
of a message as the text of its headers, from which the last functions read the addresses.
"""

import re
from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from datetime import UTC, datetime
from email.header import decode_header, make_header
from email.utils import getaddresses
from typing import Any

import dlt
from dlt.common import logger
from dlt.extract import DltResource
from dlt.sources.helpers import requests
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.rest_api.config_setup import create_auth

type Json = Any

type RowsOf = Callable[[dict[str, Json]], Iterator[dict[str, Json]]]

NOT_FOUND = 404
PAGE = 500
# What an address looks like. The parser also returns the pieces of a header that it cannot read.
ADDRESS = re.compile(r"""[^\s@<>"(),:;]+@[\w.-]+""")


@dataclass(frozen=True)
class Mailbox:
    """One mailbox of the Gmail API."""

    api: RESTClient

    def get(self, path: str, params: Mapping[str, str | int]) -> dict[str, Json]:
        response = self.api.get(path, params=dict(params))
        response.raise_for_status()
        return response.json()

    def position(self) -> str:
        """Return the position of the mailbox's history right now."""
        return str(self.get("profile", {})["historyId"])

    def every_id(self, query: str | None) -> Iterator[list[str]]:
        """Yield the ids of all messages, or of the messages that match `query`, a page at a time."""
        params: dict[str, str | int] = {"maxResults": PAGE, **({"q": query} if query else {})}
        while True:
            page = self.get("messages", params)
            yield [message["id"] for message in page.get("messages", [])]
            if "nextPageToken" not in page:
                return
            params["pageToken"] = page["nextPageToken"]

    def history(self, position: str) -> tuple[list[dict[str, Json]], str] | None:
        """Return the history records since `position` and the new position.

        Returns None when Gmail no longer keeps the history from `position`.
        """
        records: list[dict[str, Json]] = []
        params: dict[str, str | int] = {"startHistoryId": position, "maxResults": PAGE}
        while True:
            try:
                page = self.get("history", params)
            except requests.HTTPError as error:
                if error.response is not None and error.response.status_code == NOT_FOUND:
                    return None
                raise
            records += page.get("history", [])
            if "nextPageToken" not in page:
                return records, str(page.get("historyId", position))
            params["pageToken"] = page["nextPageToken"]


def changes_of(records: list[dict[str, Json]]) -> list[dict[str, Json]]:
    """Return one item per message that the history records name.

    An item has the message's `id`, whether the message was `deleted`, and the ids of the labels
    that were `removed` from it. A label that was removed and added again is not removed.
    """
    deleted: set[str] = set()
    labels: dict[str, dict[str, bool]] = {}
    for record in records:
        for added in record.get("messagesAdded", []):
            labels.setdefault(added["message"]["id"], {})
        for change, present in (("labelsAdded", True), ("labelsRemoved", False)):
            for entry in record.get(change, []):
                of_message = labels.setdefault(entry["message"]["id"], {})
                for label in entry.get("labelIds", []):
                    of_message[label] = present
        for removed in record.get("messagesDeleted", []):
            deleted.add(removed["message"]["id"])
            labels.setdefault(removed["message"]["id"], {})
    return [
        {
            "id": identifier,
            "deleted": identifier in deleted,
            "removed": [label for label, present in of_message.items() if not present],
        }
        for identifier, of_message in labels.items()
    ]


def changed_messages(
    name: str, client: Mapping[str, Json], scope: Mapping[str, str], since: str | None
) -> DltResource:
    """Return the dlt resource `name` that yields the messages to read again and to delete.

    The resource yields lists of items, as the lists that dlt's REST source reads do. `since`
    limits the first collection to the messages received after that time.
    """
    mailbox = Mailbox(
        RESTClient(
            base_url=f"{client['base_url']}/gmail/v1/users/{scope['userId']}",
            auth=create_auth(client["auth"]) if "auth" in client else None,
            # The session sends a request again that Gmail answers with one of the answers
            # that `throttled` names in `vendor.yaml`.
            session=client["session"],
        )
    )
    start = datetime.fromisoformat(since) if since else None
    # A start without a time zone is read in UTC, so that it is the same time on every machine.
    if start is not None and start.tzinfo is None:
        start = start.replace(tzinfo=UTC)
    query = f"after:{int(start.timestamp())}" if start else None

    @dlt.resource(name=name, selected=False)
    def messages() -> Iterator[list[dict[str, Json]]]:
        state = dlt.current.resource_state()
        found = mailbox.history(state["position"]) if "position" in state else None
        if found is None:
            if "position" in state:
                logger.warning(
                    f"Gmail no longer keeps the history from position {state['position']}: "
                    "every message is listed again, and a message that was deleted or a label "
                    "that was removed since that position keeps its row"
                )
            # The position is read first, so that a change during the reading is in the next history.
            position = mailbox.position()
            for page in mailbox.every_id(query):
                yield [{"id": identifier, "deleted": False, "removed": []} for identifier in page]
        else:
            records, position = found
            yield changes_of(records)
        state["position"] = position

    return messages


def decoded(name: str) -> str:
    """Return a name as a person reads it. One that cannot be decoded stays as it was sent."""
    try:
        return str(make_header(decode_header(name)))
    except LookupError, ValueError:
        return name


def named_in(message: dict[str, Json], header: str) -> dict[str, str | None]:
    """Return the addresses that a header of the message names, each with its name if it has one.

    An address is written in lower case, so that one mailbox is one contact. What is no address
    is left out, such as `undisclosed-recipients:;`.
    """
    found: dict[str, str | None] = {}
    for held in message.get("payload", {}).get("headers", []):
        if held["name"].lower() != header:
            continue
        # The strict parser gives nothing for a header with one address that it cannot read.
        for name, address in getaddresses([held["value"]], strict=False):
            if ADDRESS.fullmatch(address):
                key = address.lower()
                found[key] = found.get(key) or decoded(name) or None
    return found


def contacts(_client: Mapping[str, Json]) -> RowsOf:
    """Return the function that yields everyone a message names whom no message before it named."""
    seen: set[str] = set()

    def of_message(message: dict[str, Json]) -> Iterator[dict[str, Json]]:
        people: dict[str, str | None] = {}
        for header in ("from", "to", "cc"):
            for address, name in named_in(message, header).items():
                people[address] = people.get(address) or name
        for address, name in people.items():
            if address not in seen:
                seen.add(address)
                yield {"address": address, "name": name}

    return of_message


def addresses_in(header: str) -> RowsOf:
    """Return the function that yields a row for every address that a header of a message names."""

    def of_message(message: dict[str, Json]) -> Iterator[dict[str, Json]]:
        yield from ({"address": address} for address in named_in(message, header))

    return of_message


def senders(_client: Mapping[str, Json]) -> RowsOf:
    """Return the function that yields who a message is from."""
    return addresses_in("from")


def recipients(_client: Mapping[str, Json]) -> RowsOf:
    """Return the function that yields who a message is to."""
    return addresses_in("to")


def copied(_client: Mapping[str, Json]) -> RowsOf:
    """Return the function that yields who a message is copied to."""
    return addresses_in("cc")
