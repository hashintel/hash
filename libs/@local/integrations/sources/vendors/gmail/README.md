# Gmail

Collects one Gmail mailbox over the Gmail REST API. Each table has one row per item, keyed by Gmail's `id`.

The mailbox is named by the setting `userId`: its address, or `me` for the owner of the token.

This describes `source.v1.yaml`: 4 tables, 28 columns and 3 references. It has run against a fake Gmail and not against a mailbox.

| Table            | Read from                                              | Key                      | Refers to        |
| ---------------- | ------------------------------------------------------ | ------------------------ | ---------------- |
| `labels`         | the list `/labels`                                     | `id`                     |                  |
| `threads`        | the list `/threads`                                    | `id`                     |                  |
| `messages`       | `/messages/{id}`, once per message that changed        | `id`                     | threads          |
| `message_labels` | one row per label id of a message                      | `message_id`, `label_id` | messages, labels |

The paths are below `/gmail/v1/users/{userId}`.

## Changes

`feed.py` finds the messages to read. The first collection reads the id of every message and remembers the position of the mailbox's history. Each later collection reads the list `/history` from the remembered position, which names the messages that were added, deleted, or given or stripped of a label.

- A message that was added or whose labels changed is read again.
- A message that was deleted has its row deleted from `messages`.
- A label that was removed from a message has its row deleted from `message_labels`.

Gmail keeps the history for about a week. When the remembered position is older, Gmail answers with 404 and every message is read again. A message that was deleted in that time keeps its row.

The rows of a deleted message stay in `message_labels`.

`labels` and `threads` are read whole on every collection.

## What a message holds

A message is read with `format: metadata`: its headers, without its body and without its attachments. The sender, the recipients and the subject are entries of `payload.headers`, which is collected as one json column.

`inventory.json` lists all 13 lists of the Gmail API.

## What a person wrote

- **`vendor.yaml`:**
  - the connection: the API address, how the token is sent, and how lists are paged
  - the 4 tables: which lists are collected, that a message is read by its id without its body, and that the label ids of a message become the link table `message_labels`
  - 1 reference, from a message to its thread
  - `skip`, which is empty today
- **`feed.py`:** the Python function that finds the messages that changed or were deleted. Gmail's lists cannot be asked for changed rows, and no setting can describe its history. It is the only code written for one vendor.

## What is generated

The 28 columns with their types and whether they can be null, the fetch settings, and the two references of the link table. Google publishes a Discovery document, which is read in the shape of an OpenAPI description.

## Commands

```sh
uv run sources.py pin gmail
uv run sources.py inventory gmail
uv run sources.py generate gmail
uv run sources.py check gmail
GMAIL_TOKEN=... uv run sources.py run gmail --secret-from GMAIL_TOKEN --set userId=me
```

The run step has not run against a mailbox. The [main README](../../README.md) says what each step does.
