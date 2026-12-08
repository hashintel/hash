# Gmail

Collects one Gmail mailbox over the Gmail REST API. Each table has one row per item, keyed by Gmail's `id`.

The mailbox is named by the setting `userId`: its address, or `me` for the owner of the token.

This describes `source.v1.yaml`: 4 tables, 28 columns and 3 relations. It has run against a fake Gmail and not against a mailbox.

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

## How the files are made

| Step                              | Done by         | Result                                                                                       |
| --------------------------------- | --------------- | -------------------------------------------------------------------------------------------- |
| 1. Write the settings             | a person        | The top of `vendor.yaml`, with `tables` still empty: what Gmail's description does not state |
| 2. Download the description       | `pin`           | `description.whole.json`: Gmail's whole description, which git does not keep                 |
| 3. List every list                | `inventory`     | `inventory.json`: 13 lists, each with the schema of its items                                |
| 4. Choose the tables              | a person        | `tables` in `vendor.yaml`: 4 tables and the list of message ids                              |
| 5. Write the change feed          | a person        | `feed.py`: the Python function that finds the messages that changed or were deleted          |
| 6. Declare the relations          | a person        | `relations` in `vendor.yaml`: 1 relation, from a message to its thread                       |
| 7. Cut the pinned part            | `pin --cached`  | `description.json`: the chosen lists and every schema they refer to                          |
| 8. Generate the tables            | `generate`      | `source.v1.yaml`: 28 columns, the fetch settings of each table, and 2 more relations         |
| 9. Check against the description  | `check`         | A report of the columns and relations the description does not support                       |
| 10. Collect and check the data    | `run`           | A local DuckDB file. This step has not run against a mailbox                                 |

A person decides three things that the description does not state:

- **The tables:** which lists are collected, that a message is read by its id without its body, and that the label ids of a message become the link table `message_labels`.
- **The change feed.** Gmail's lists of messages and threads cannot be asked for changed rows, so `feed.py` reads the mailbox's history. It is the only code written for one vendor.
- **The relation** from a message to its thread.

The script writes the columns with their types and whether they can be null, the fetch settings, and the two relations of the link table. Google publishes a Discovery document, which the script reads in the shape of an OpenAPI description.
