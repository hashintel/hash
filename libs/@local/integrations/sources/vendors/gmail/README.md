# Gmail

Collects the metadata of one Gmail mailbox over the Gmail REST API: which messages, threads and labels it holds, and the headers of each message. It does not collect what a message says: no body and no attachments.

Each table has one row per item, keyed by Gmail's `id`. Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

The mailbox is named by the setting `userId`: its address, or `me` for the owner of the token.

This describes `source.v1.yaml`: 4 tables, 39 columns and 3 references. It has run against one private mailbox: the messages of one day, without `threads`.

| Table            | Read from                                              | Key                      | Refers to        |
| ---------------- | ------------------------------------------------------ | ------------------------ | ---------------- |
| `labels`         | the list `/labels`                                     | `id`                     |                  |
| `threads`        | the list `/threads`                                    | `id`                     |                  |
| `messages`       | `/messages/{id}`, once per message that changed        | `id`                     | threads          |
| `message_labels` | one row per label id of a message                      | `message_id`, `label_id` | messages, labels |

The paths are below `/gmail/v1/users/{userId}`.

## What is collected and what is not

| Collected                                                               | Not collected                                                    |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------- |
| The labels of the mailbox                                               | The body of a message, as text or as HTML                        |
| Each message: its ids, size, time of receipt, preview line and headers  | Attachments: neither their names nor their files                 |
| Which labels each message has                                           | Drafts as a table of their own                                   |
| The threads                                                             | The settings of the mailbox: filters, forwarding, send-as addresses |

- **The preview line is the only content.** `snippet` holds the first words of the body, as Gmail shows them in the list of messages.
- **The body is left out on purpose.** A message is read with `format: metadata`, which returns no body. The token's scope would allow it.
- **Adding the body needs code.** Gmail returns it as a tree of parts, each encoded, and a mail often holds the same content twice, as text and as HTML. No path in `vendor.yaml` can pick it out.
- **A draft is not missing.** It is a message with the label `DRAFT`. Gmail's list of drafts adds only an id of the draft.
- **People are text.** Gmail's API has no contacts. A sender or a recipient exists only as the value of `from` or `to`.

## Changes

`feed.py` finds the messages to read. The first collection reads the id of every message and remembers the position of the mailbox's history. Each later collection reads the list `/history` from the remembered position, which names the messages that were added, deleted, or given or stripped of a label.

- A message that was added or whose labels changed is read again.
- A message that was deleted has its row deleted from `messages`.
- A label that was removed from a message has its row deleted from `message_labels`.

Gmail keeps the history for about a week. When the remembered position is older, Gmail answers with 404 and every message is read again. A message that was deleted in that time keeps its row.

The rows of a deleted message stay in `message_labels`.

`labels` and `threads` are read whole on every collection. The list of threads returns 500 a request, so a mailbox of 60,000 threads takes 120 requests each time.

## What a message holds

A message is read with `format: metadata`: its headers, without its body and without its attachments.

Gmail returns the headers as a list of names and values. 11 of them are columns of `messages`, the header fields that RFC 8621 gives an email:

| Column                         | Header                          |
| ------------------------------ | ------------------------------- |
| `subject`                      | Subject                         |
| `from`, `sender`, `reply_to`   | From, Sender, Reply-To          |
| `to`, `cc`, `bcc`              | To, Cc, Bcc                     |
| `date`                         | Date                            |
| `internet_message_id`          | Message-ID                      |
| `in_reply_to`, `references`    | In-Reply-To, References         |

- **Each is text and can be null.** The value is the header's value as Gmail returns it: nothing is parsed. A mail standard requires only Date and From, and real mail lacks those too.
- **A name matches without regard to case,** and of a header that a message holds twice, the last one counts.
- **`from`, `to` and `references` are words of SQL** and need quotes in a query.
- **All headers** stay in `payload`, which is one json column.

`inventory.json` lists all 13 lists of the Gmail API.

## What a person wrote

- **`vendor.yaml`:**
  - the connection: the API address, how the token is sent, and how lists are paged
  - the 4 tables: which lists are collected, that a message is read by its id without its body, and that the label ids of a message become the link table `message_labels`
  - the 11 header columns of a message: the name of each column and the header it is read from
  - 1 reference, from a message to its thread
  - `skip`, which is empty today
- **`feed.py`:** the Python function that finds the messages that changed or were deleted. Gmail's lists cannot be asked for changed rows, and no setting can describe its history. It is the only code written for one vendor.

## What is generated

The 39 columns with their types and whether they can be null, the fetch settings, and the two references of the link table. Google publishes a Discovery document, which is read in the shape of an OpenAPI description.

## Commands

```sh
uv run sources.py pin gmail
uv run sources.py inventory gmail
uv run sources.py generate gmail
uv run sources.py check gmail
```

The [main README](../../README.md) says what each step does.

## Running against a mailbox

The source takes an OAuth access token of the mailbox's Google account, with the scope `gmail.readonly`. Google's OAuth 2.0 Playground gives one without any setup. The token lasts one hour.

1. Open <https://developers.google.com/oauthplayground>.
2. In step 1, enter the scopes under "Input your own scopes", separated by a space, and click "Authorize APIs". The second scope is for Google Drive: leave it out to read the mailbox only.

   ```text
   https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/drive.readonly
   ```

3. Pick the account and allow the access.
4. In step 2, click "Exchange authorization code for tokens" and copy the access token.
5. Put the token in the environment of the shell that runs the commands. On macOS this reads it from the clipboard, so it is in no file and not in the shell's history:

   ```sh
   export GMAIL_TOKEN="$(pbpaste)"
   ```

This shows the token's scopes and the seconds it has left, without the token:

```sh
curl -s https://oauth2.googleapis.com/tokeninfo -d access_token="$GMAIL_TOKEN" | jq '{scope, expires_in}'
```

Then, from the folder of `sources.py`:

```sh
uv run sources.py compare gmail
uv run sources.py run gmail --secret-from GMAIL_TOKEN --set userId=me --since 2026-12-01
```

- **`compare`** collects the first 10 rows of every list. It reads the token from the variable that `compare.yaml` names.
- **`run`** collects the mailbox twice. The first collection reads each message with a request of its own, so `--since` keeps a large mailbox within the hour: only messages received after that day are read.
- **After an hour** the token is refused. For 24 hours, "Refresh access token" in step 2 of the Playground gives a new one.
- **To withdraw the access,** remove "Google OAuth 2.0 Playground" at <https://myaccount.google.com/permissions>.

A token that lasts longer needs an OAuth client of our own and its refresh token. Nothing here exchanges a refresh token, so a collection has to finish within the hour.
