"""The files of a Drive that are new, changed or removed since the last collection.

Drive keeps a list of the changes of an account, its change log, which is read from a page
token. The first collection asks for the token of the log's end, lists every file and keeps the
token. Each later collection reads the log from the kept token, and keeps the token that the log
ends with. Drive says that such a token does not expire.

An entry of the log names a file. It holds the file as it is now, or it says that the file was
removed: deleted for good, or no longer visible to the account. A trashed file is not removed.
It is a changed file whose `trashed` says so.

The log is read as the account's own, with Drive's defaults: it holds the files of "My Drive"
and of "Shared with me", and no file of a shared drive. That is what the list of files holds.
"""

from collections.abc import Callable, Iterator, Mapping
from dataclasses import dataclass
from typing import Any

import dlt
from dlt.extract import DltResource
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.rest_api.config_setup import create_auth

type Json = Any

# The most files or changes that Drive returns for one request.
PAGE = 1000
# Without `fields`, Drive returns four fields of a file. `*` asks for all of them, in the list
# of files and in the file of a change alike.
FIELDS = "*"


@dataclass(frozen=True)
class Drive:
    """The Drive of one account, over the Drive API."""

    api: RESTClient

    def get(self, path: str, params: Mapping[str, str | int]) -> dict[str, Json]:
        response = self.api.get(path, params=dict(params))
        response.raise_for_status()
        return response.json()

    def start_token(self) -> str:
        """Return the token of the end of the change log right now."""
        return str(self.get("changes/startPageToken", {})["startPageToken"])

    def every_file(self) -> Iterator[list[dict[str, Json]]]:
        """Yield every file of the account, a page at a time."""
        params: dict[str, str | int] = {"fields": FIELDS, "pageSize": PAGE}
        while True:
            page = self.get("files", params)
            yield page.get("files", [])
            if "nextPageToken" not in page:
                return
            params["pageToken"] = page["nextPageToken"]

    def changes(self, token: str) -> tuple[list[dict[str, Json]], str]:
        """Return the entries of the change log since `token`, and the token that the log ends with."""
        entries: list[dict[str, Json]] = []
        params: dict[str, str | int] = {"pageToken": token, "pageSize": PAGE, "fields": FIELDS}
        while True:
            page = self.get("changes", params)
            entries += page.get("changes", [])
            if "nextPageToken" not in page:
                return entries, str(page["newStartPageToken"])
            params["pageToken"] = page["nextPageToken"]


def changes_of(entries: list[dict[str, Json]]) -> list[dict[str, Json]]:
    """Return one item per file that the entries of the change log name.

    An item has the file's `id` and whether the file was `deleted`, which is what Drive calls
    removed. The item of a file that is still there holds the `file` as well. The log is in the
    order of the changes, so of several entries for one file the last one counts.
    """
    items: dict[str, dict[str, Json]] = {}
    for entry in entries:
        if "fileId" not in entry:
            # An entry can be about a shared drive, and names no file then.
            continue
        identifier = entry["fileId"]
        if entry.get("removed"):
            items[identifier] = {"id": identifier, "deleted": True}
        else:
            items[identifier] = {"id": identifier, "deleted": False, "file": entry["file"]}
    return list(items.values())


def changed_files(
    name: str, client: Mapping[str, Json], _scope: Mapping[str, str], _since: str | None
) -> DltResource:
    """Return the dlt resource `name` that yields the files to write and to delete.

    The resource yields lists of items, as the lists that dlt's REST source reads do. An item
    is as `changes_of` describes it.
    """
    drive = Drive(
        RESTClient(
            base_url=f"{client['base_url']}/drive/v3",
            auth=create_auth(client["auth"]) if "auth" in client else None,
            # The session sends a request again that Drive answers with one of the answers
            # that `throttled` names in `vendor.yaml`.
            session=client["session"],
        )
    )

    @dlt.resource(name=name, selected=False)
    def files() -> Iterator[list[dict[str, Json]]]:
        state = dlt.current.resource_state()
        token = state.get("token")
        if token is None:
            # The token is read first, so that a change during the listing is in the next log.
            token = drive.start_token()
            for page in drive.every_file():
                yield [{"id": file["id"], "deleted": False, "file": file} for file in page]
        else:
            entries, token = drive.changes(token)
            yield changes_of(entries)
        state["token"] = token

    return files


def file_of(_client: Mapping[str, Json]) -> Callable[[dict[str, Json]], Iterator[dict[str, Json]]]:
    """Return the function that yields the file of one item of `changed_files`.

    The item of a removed file holds no file, so it gives no row here. Its row is the one that
    marks the file as deleted.

    A file is in one folder and has one owner at most, and Drive gives both as a list. The
    file gets the first of each as `parent_id` and `owner_id`.
    """

    def of_item(item: dict[str, Json]) -> Iterator[dict[str, Json]]:
        if "file" in item:
            file = item["file"]
            owners = [owner.get("permissionId") for owner in file.get("owners", [])]
            yield {
                **file,
                "parent_id": next(iter(file.get("parents", [])), None),
                "owner_id": next(iter(owners), None),
            }

    return of_item
