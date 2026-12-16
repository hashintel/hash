"""The blocks of a Notion page, read level by level.

Notion returns the children of a page or of a block, 100 a request, and only one level. A block
says whether it has children of its own, so the blocks below a page are read by asking again for
every block that has some. The order of the blocks is the order of the list: a block has no
field for it. Each block is given its position among the blocks of its parent, the block before
it there and its depth below the page, so that the page can be put together again.

A block holds its text as a list of pieces, each with its formatting. Each block is also given
that text in one piece, without the formatting.

A synced block that copies another is not read below. Notion lists the blocks of the original
there, and they are blocks of the original's page: read below the copy as well, each would be
written a second time, for the copy's page. The copy's own row names its original.
"""

from collections.abc import Callable, Iterator, Mapping
from typing import Any

from dlt.sources.helpers.requests import HTTPError
from dlt.sources.helpers.rest_client import RESTClient
from dlt.sources.helpers.rest_client.paginators import JSONResponseCursorPaginator
from dlt.sources.rest_api.config_setup import create_auth

type Json = Any

NOT_FOUND = 404
# A block of these types stands for a page or a database of its own. Its content is not below it.
STANDS_FOR_ANOTHER = {"child_page", "child_database"}
# Notion sets no limit to how deep blocks nest. Below this depth nothing is read.
DEEPEST = 30


def copies_another(block: Mapping[str, Json]) -> bool:
    """Return whether `block` is a synced block that shows the content of another synced block."""
    synced = block.get("synced_block")
    return isinstance(synced, dict) and synced.get("synced_from") is not None


def text_of(block: Mapping[str, Json]) -> str | None:
    """Return the text of `block` without its formatting, or None for a block that holds no text.

    A block keeps its own part under the key that its type names. A paragraph, a heading, a list
    item, a quote, a to-do, a toggle, a callout and a piece of code hold their text there as
    `rich_text`: a list of pieces, each with the text it shows as `plain_text`.
    """
    part = block.get(str(block.get("type")))
    pieces = part.get("rich_text") if isinstance(part, dict) else None
    if not isinstance(pieces, list):
        return None
    return "".join(str(piece.get("plain_text", "")) for piece in pieces)


def blocks(client: Mapping[str, Json]) -> Callable[[dict[str, Json]], Iterator[dict[str, Json]]]:
    """Return the function that yields the blocks below one page, each with its place.

    A block gets `position`, counted from 0 among the blocks of its parent, and `depth`, which
    is 1 for a block of the page itself. It gets `previous_block_id`, the block before it among
    the blocks of its parent, which the first one lacks, and `text`, its text in one piece.
    """
    notion = RESTClient(
        base_url=str(client["base_url"]),
        headers=client.get("headers"),
        auth=create_auth(client["auth"]) if "auth" in client else None,
        paginator=JSONResponseCursorPaginator(
            cursor_path="next_cursor", cursor_param="start_cursor"
        ),
        # The session that sends a request again, when `vendor.yaml` names answers as `throttled`.
        session=client["session"],
    )

    def of_page(page: dict[str, Json]) -> Iterator[dict[str, Json]]:
        # A block's key is its id, so it is written once for a page, however often it is listed.
        seen: set[str] = set()

        def below(parent: str, depth: int) -> Iterator[dict[str, Json]]:
            position = 0
            previous: str | None = None
            try:
                for listed in notion.paginate(
                    f"/v1/blocks/{parent}/children",
                    params={"page_size": 100},
                    data_selector="results",
                ):
                    for block in listed:
                        if block["id"] in seen:
                            continue
                        seen.add(block["id"])
                        yield {
                            **block,
                            "position": position,
                            "depth": depth,
                            "previous_block_id": previous,
                            "text": text_of(block),
                        }
                        position += 1
                        previous = block["id"]
                        goes_deeper = (
                            block["has_children"]
                            and block["type"] not in STANDS_FOR_ANOTHER
                            and not copies_another(block)
                            and depth < DEEPEST
                        )
                        if goes_deeper:
                            yield from below(block["id"], depth + 1)
            except HTTPError as error:
                # The page or the block is gone since it was listed.
                if error.response is None or error.response.status_code != NOT_FOUND:
                    raise

        yield from below(str(page["id"]), 1)

    return of_page
