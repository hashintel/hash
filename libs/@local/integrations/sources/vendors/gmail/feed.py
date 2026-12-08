"""The messages of a mailbox that are new, changed or deleted since the last collection.

Gmail keeps a list of the changes of a mailbox, its history, which is read from a position. The
first collection reads the id of every message and remembers the position the mailbox was at.
Each later collection reads the history from the remembered position. Gmail keeps the history
for about a week: when the position is older, it answers with 404, and every id is read again.
"""

from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from datetime import datetime

import dlt
from dlt.extract import DltResource
from dlt.sources.helpers import requests
from dlt.sources.helpers.rest_client.auth import AuthConfigBase
from dlt.sources.rest_api.config_setup import create_auth

type Json = dict[str, Json] | list[Json] | str | float | bool | None

NOT_FOUND = 404
PAGE = 500


@dataclass(frozen=True)
class Mailbox:
    """One mailbox of the Gmail API."""

    url: str
    auth: AuthConfigBase | None

    def get(self, path: str, params: Mapping[str, str | int]) -> dict[str, Json]:
        response = requests.get(f"{self.url}/{path}", params=dict(params), auth=self.auth)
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
        url=f"{client['base_url']}/gmail/v1/users/{scope['userId']}",
        auth=create_auth(client["auth"]) if "auth" in client else None,
    )
    query = f"after:{int(datetime.fromisoformat(since).timestamp())}" if since else None

    @dlt.resource(name=name, selected=False)
    def messages() -> Iterator[list[dict[str, Json]]]:
        state = dlt.current.resource_state()
        found = mailbox.history(state["position"]) if "position" in state else None
        if found is None:
            # The position is read first, so that a change during the reading is in the next history.
            position = mailbox.position()
            for page in mailbox.every_id(query):
                yield [{"id": identifier, "deleted": False, "removed": []} for identifier in page]
        else:
            records, position = found
            yield changes_of(records)
        state["position"] = position

    return messages
