# Notion

Collects a Notion workspace over Notion's REST API: its users, data sources, databases and pages, the blocks of its pages, and the pages in its trash.

Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

## Tables

This describes `source.v1.yaml`: 6 tables, 109 columns and 18 references. It has run against two workspaces:

- **With a connection:** 149 pages, 7 data sources, 5 users and 2,169 blocks, in 445 requests and about two and a half minutes.
- **With a personal access token,** and so without `users`: 135 pages, 10 data sources and 1,130 blocks, in 371 requests and about two minutes.

| Table           | Read from                                         | Key  | Refers to                             |
| --------------- | ------------------------------------------------- | ---- | ------------------------------------- |
| `users`         | the list `/v1/users`                              | `id` |                                       |
| `data_sources`  | search, for data sources                          | `id` | databases, users                      |
| `databases`     | `/v1/databases/{id}`, once per data source        | `id` | pages                                 |
| `pages`         | search, for pages, newest edit first              | `id` | pages, data sources, databases, users |
| `blocks`        | `walk.py`, once per page that changed             | `id` | pages, blocks, users                  |
| `trashed_pages` | search, for pages in the trash, newest edit first | `id` | pages                                 |

The token is that of a connection with the capabilities to read content and user information. The connection sees the pages that are shared with it, and every page below them.

A personal access token works for every table but `users`: Notion answers that such a token cannot list users. Leave `users` out of the selection then.

## How a workspace is laid out

- **A database is a container.** It has a title and a place in a page.
- **A data source is a table inside a database.** Its `properties` hold the columns: the name, the type and the settings of each.
- **A row is a page whose parent is a data source.** Its `properties` hold one value per column.
- **Any other page has a page or the workspace as its parent.** Its only property is the title.
- **Every object names its parent.** `parent_type` says which kind, and the id is in the column of that kind: `parent_page_id`, `parent_data_source_id`, `parent_database_id` or `parent_block_id`. The tree of a workspace is a join over these columns.
- **Teamspaces and folders are not in the API.** The top page of a teamspace has the workspace as its parent, like any top-level page.

## Changes

- **`pages` and `trashed_pages` each have a cursor.** Search is read newest edit first, and reading stops at the first page that is older than the last edit time collected.
- **The pages of the last two minutes are read again by every collection,** with their blocks: `lag: 120` in `vendor.yaml`. Notion gives the edit time to the minute, and an edit of a page's text changes a block and nothing of the page but that time. A page that is edited again in the minute in which it was collected comes back the same. Without the lag dlt takes it for a row it already has and drops it, and the blocks are not read. The two minutes count back from the newest edit time that was collected, so the page edited last is read again even when nothing changed.
- **`blocks` follows `pages`.** It is read again for every page that search returned.
- **An edit of a block moves its page's edit time,** also for a block inside another block. A test page showed it, and of the 1,130 blocks of the workspace none was edited after its page.
- **Deleting a block in the Notion app moves its page's edit time,** for a top-level block and for one inside another block. Adding a block does too.
- **Deleting a block through the API does not move its page's edit time.** A later collection reads such a page again only when something else on it changes.
- **Whether an edit of a child page moves its parent page is not tested.** The block that stands for a child page or a child database carries the child's edit time.
- **Search shows a new page after about 3 seconds,** and an edit at once, in the one test.
- **`users`, `data_sources` and `databases` are read whole** on every collection.
- **A later collection read only what had changed.** Six pages of the first workspace were changed by hand: the property of a row, the name of a row, and the text of a paragraph. The next collection read those six pages and their 8 blocks, in 23 requests.
- **Changing the rows of a database moves the edit time of the database** and of its data source.

## Blocks

`walk.py` reads the blocks below a page. Notion returns one level of children a request, so the walk asks again for every block that has children.

- **One table holds every type of block.** `type` names it, and `payload` holds the part that Notion keeps under the key of that name: the text of a paragraph, the state of a to-do.
- **A block has no field for its order.** The order is the order of Notion's list, so the walk writes `position`, counted from 0 among the blocks of one parent, and `depth`, which is 1 for a block of the page itself. It also writes `previous_block_id`, the block before it among the blocks of its parent, which the first one lacks.
- **`text` is a block's text in one piece.** Notion holds the text of a paragraph, a heading, a list item, a quote, a to-do, a toggle, a callout and a piece of code as a list of pieces with their formatting, inside `payload`. The walk joins what the pieces show. A block of another type has no `text`, and an empty paragraph has an empty one.
- **A page is put together again** from `page_id`, `parent_block_id`, `position` and `depth`. In the workspace every block below the first level found its parent one level up, and no parent had a gap or a repeat in its positions.
- **A synced block that copies another is not read below.** Notion lists the blocks of the original below a copy. They are blocks of the original's page, and read below the copy as well each would be written a second time, for the copy's page. The copy's row names its original, as `synced_from` in `payload`. The blocks a copy shows are so held only when the original's page is collected. No workspace that was collected has a synced block, so this is not tested against Notion.
- **The walk stops** at a block that stands for a child page or a child database, at a synced block that copies another, at a block it has already read in the page, and below a depth of 30.

## API version

The source sends `Notion-Version: 2026-03-11`. Notion's newest version is `2026-12-01`. They differ in what a list of pages returns, in the name of a person who has none, and in the format of a comment's text:

|                                        | `2026-03-11`                | `2026-12-01`                                                                           |
| -------------------------------------- | --------------------------- | -------------------------------------------------------------------------------------- |
| A list of pages returns                | every property of each page | only the title property                                                                |
| To get every property                  | nothing more                | one read per page, or every property named in `filter_properties`, which is not tested |
| The pages of a workspace of 20,000     | about 200 requests          | about 20,200 requests                                                                  |
| A later collection of 50 changed pages | 1 request                   | 51 requests                                                                            |

- **Why the older version.** It needs fewer requests. Search returns 100 pages a request, each with all its properties.
- **What it costs.** Notion says a list that computes every property is slow, and formulas, rollups and relations are the slowest.
- **How to upgrade.** Change the header in `vendor.yaml`, and read each changed page by its id, which returns every property on both versions. The data stays the same and a collection sends more requests.
- **Whether the version stays.** Notion states no plan to stop an older version. See [Versioning](https://developers.notion.com/reference/versioning).

## What is not collected

- **Comments are not collected.** `vendor.yaml` defines `comments` and lists it under `skip`. A comment that is added, resolved or deleted does not move the edit time of its page, and the comments would be read only for a page that changed. So the table would hold the comments as they were when each page last changed in another way. Notion's webhooks report a comment that is created, updated or deleted; the source does not use webhooks.

`inventory.json` lists the 10 `GET` lists that the inventory step finds in Notion's description. Search and the query of a data source are `POST` lists and are not in it.

Not defined either:

- **The comments of a block.** Notion lists them only for the block's id, which is one request per block.
- **The rows of a data source through its own query,** the only complete list of the rows. It needs a decision of its own.
- **Views, templates, emojis and file uploads** are settings, not content.

## Limits

Finding pages:

- **Search is not a complete list.** Notion says that search "can't provide a complete inventory" and that its index lags. A page that search does not return is not collected.
- **A page that is shared later may keep its old edit time,** which is not tested. A later collection would then stop before it reaches that page.

Pages that leave:

| What happened            | What the API returns                              | What is collected                                            |
| ------------------------ | ------------------------------------------------- | ------------------------------------------------------------ |
| Moved to the trash       | The page has `in_trash: true` and a new edit time | A row in `trashed_pages`. The row in `pages` stays as it was |
| Deleted for good         | `404` with `object_not_found`                     | The row stays                                                |
| No longer shared with us | `404` with `object_not_found`                     | The row stays                                                |

A page that is deleted and a page that is no longer shared answer the same, so the two cannot be told apart.

A page in the trash leaves search and is listed by a search for the trash, which fills `trashed_pages`. It can still be read by its id. Its blocks answer `404`.

- **A page is in the trash when its row in `trashed_pages` is newer than its row in `pages`,** by `last_edited_time`, or when it has no row in `pages`.
- **A restored page is expected to return to search with a new edit time,** which makes its row in `pages` the newer one. That is untested: the API restores no top-level page outside a teamspace.
- **The workspace's trash held 3 pages,** all three made for the tests.

Blocks:

- **A block that was removed from a page keeps its row.** Notion leaves it out of the page's list, and no list names the blocks that are gone. Asked for by its id, the block answers with `in_trash: true`, and the collection keeps no earlier ids to ask for. Its page and the page's other blocks are written by one load, so a block of a page with another `_dlt_load_id` than the page's row is one that is gone.
- **A block whose parent is a database is not read.** The walk starts from pages, and Notion also lets a block hang below a database. In the workspace only a wiki has such blocks: they are the content of its home page.

What a row holds:

- **`properties` is one json column.** A relation holds at most 25 entries there, a people property can leave some out, and a formula or a rollup that depends on more than that can be wrong.
- **`users` does not hold guests.** A column that refers to a user can hold an id without a row.
- **`parent_block_id` can name a block without a row.** That is a block below a database, which is not read. In the workspace 13 of 135 pages sit inside such blocks, so their parent is not known.
- **A linked database is not collected.** It is a view of a database that sits on another page. The API returns it as a database without a data source, and databases are read from their data sources.
- **A file is a link that expires after an hour.**
