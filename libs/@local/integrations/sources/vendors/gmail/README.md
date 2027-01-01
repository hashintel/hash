# Gmail

Collects the metadata of one Gmail mailbox over the Gmail REST API: which messages and labels it holds, and the headers of each message. It does not collect what a message says: no body and no attachments.

This is a basic version. It collects a mailbox and follows the changes that Gmail's history states outright. [Limits](#limits) lists what is missing.

Each table has one row per item, keyed by Gmail's `id`. Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

The mailbox is named by the setting `userId`: its address, or `me` for the owner of the token.

## Tables

This describes `source.v1.yaml`: 7 tables, 43 columns and 8 references. It has run against one private mailbox: the messages of a few days. None of them had a Cc, so `message_copies` has only run on made-up headers.

| Table                                                     | Read from                                          | Key                      | Refers to          |
| --------------------------------------------------------- | -------------------------------------------------- | ------------------------ | ------------------ |
| `labels`                                                  | the list `/labels`                                 | `id`                     |                    |
| `messages`                                                | `/messages/{id}`, once per message that changed    | `id`                     |                    |
| `message_labels`                                          | one row per label id of a message                  | `message_id`, `label_id` | messages, labels   |
| `contacts`                                                | the headers From, To and Cc of the messages        | `address`                |                    |
| `message_senders`, `message_recipients`, `message_copies` | one row per address in From, To or Cc of a message | `message_id`, `address`  | messages, contacts |

The paths are below `/gmail/v1/users/{userId}`.

### What a message holds

A message is read with `format: metadata`: its headers, without its body and without its attachments.

Gmail returns the headers as a list of names and values. 11 of them are columns of `messages`, the header fields that RFC 8621 gives an email:

| Column                       | Header                  |
| ---------------------------- | ----------------------- |
| `subject`                    | Subject                 |
| `from`, `sender`, `reply_to` | From, Sender, Reply-To  |
| `to`, `cc`, `bcc`            | To, Cc, Bcc             |
| `date`                       | Date                    |
| `internet_message_id`        | Message-ID              |
| `in_reply_to`, `references`  | In-Reply-To, References |

- **Each is text and can be null.** The value is the header's value as Gmail returns it: nothing is parsed. A mail standard requires only Date and From, and real mail lacks those too.
- **A name matches without regard to case,** and of a header that a message holds twice, the last one counts.
- **`from`, `to` and `references` are words of SQL** and need quotes in a query.
- **All headers** stay in `payload`, which is one json column.

### Who a message names

Gmail has no list of people. `feed.py` reads the addresses from the text of the headers From, To and Cc, without a request of its own.

- **A contact is an address, in lower case.** A person with two addresses is two contacts, and a mailing list is one.
- **`name` is the name one of the messages gives the address.** Many give none, so it can be empty, and a later collection can replace it with another or with none.
- **What is no address gives no row,** such as `undisclosed-recipients:;`. The columns `from`, `to` and `cc` of `messages` keep the header as it is.
- **The rows never go stale,** because the headers of a message do not change. The rows of a deleted message stay, as in `message_labels`.

## Changes

`feed.py` finds the messages to read. The first collection reads the id of every message that is not in spam or the trash, which Gmail's list of messages leaves out, and remembers the position of the mailbox's history. Each later collection reads the list `/history` from the remembered position, which names the messages that were added, deleted, or given or stripped of a label.

- A message that was added or whose labels changed is read again.
- A message that was deleted has its row deleted from `messages`.
- A label that was removed from a message has its row deleted from `message_labels`.

Gmail usually keeps the history for a week or more, and says that it can be as short as a few hours. When the remembered position is older, Gmail answers with 404 and every message is read again. A message that was deleted in that time keeps its row, and so does a label that was removed from a message. The collection logs a warning that says so. Collecting often makes that rare and does not rule it out.

The rows of a deleted message stay in `message_labels`.

`labels` is read whole on every collection, in one request.

## Too many requests

Gmail limits the rate of requests, for a mailbox and for the project of the OAuth client. It answers a request over the limit with the status 403 and the reason `rateLimitExceeded` or `userRateLimitExceeded`, or with the status 429.

- **Such a request is sent again,** by the lists and by `feed.py`: 5 attempts, with waits of 1, 2, 4 and 8 seconds. `throttled` in `vendor.yaml` names the two reasons. After a 429, dlt sends again by itself.
- **When the attempts are used up, the collection fails,** as after any request that Gmail refuses: with the status 403 and the address of the request. Nothing is loaded.
- **Any other 403 fails at once:** a token without the scope, or the reason `dailyLimitExceeded`, the daily limit of the project, which no wait of seconds lifts.
- **No case holds such an answer.** Gmail gives it only when the limit is reached. The [made-up vendor](../../tests/example/README.md) has the cases for a request that is sent again.

## What is not collected

| Collected                                                              | Not collected                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------- |
| The labels of the mailbox                                              | The body of a message, as text or as HTML                           |
| Each message: its ids, size, time of receipt, preview line and headers | Attachments: neither their names nor their files                    |
| Which labels each message has                                          | Drafts as a table of their own                                      |
| The thread each message belongs to, as an id on the message            | The settings of the mailbox: filters, forwarding, send-as addresses |
|                                                                        | The threads as a table of their own                                 |

- **The preview line is the only content.** `snippet` holds the first words of the body, as Gmail shows them in the list of messages.
- **The body is left out on purpose.** A message is read with `format: metadata`, which returns no body. The token's scope would allow it.
- **Adding the body needs code.** Gmail returns it as a tree of parts, each encoded, and a mail often holds the same content twice, as text and as HTML. No path in `vendor.yaml` can pick it out.
- **A draft is not missing.** It is a message with the label `DRAFT`. Gmail's list of drafts adds only an id of the draft.
- **People come from headers only.** The address book of the account is another API, Google's People API. Bcc and Reply-To are columns of `messages` and give no contact.

`threads` is defined in `vendor.yaml` and listed under `skip`. Its list cannot be asked for changes, so it would be read whole by every collection: 500 threads a request, which is 120 requests for a mailbox of 60,000 threads. The list returns no messages of a thread, and each message holds the id of its thread in `thread_id`.

`inventory.json` lists all 13 lists of the Gmail API.

## Access

- **The external ID is the mailbox's address,** the only ID that Gmail gives with this scope. Google's lasting ID of an account needs the scope `openid` as well. A mailbox whose address changes gets another external ID.
- **One mailbox per token,** an OAuth token of the mailbox's Google account with the scope `gmail.readonly`.
- **`gmail.readonly` is a restricted scope.** An app offered to other companies needs Google's app verification and a yearly security assessment. Use inside our own organization does not.
- **A token that lasts** needs an OAuth client of our own and a refresh token. The cases were recorded with a one-hour token.

## Limits

- **It follows four kinds of change and no other.** A record of the history can say that a message was added or deleted, or that a label was added or removed. A record can also name a message and say nothing more. Such a record is passed over, and its message is not read again. In one stretch of a real mailbox, 18 of 20 records were of that kind. Such a record names a message that changed in a way the four kinds do not state. Gmail says that only the labels of a stored message change, and those arrive as label changes. So what can go stale is a message's `history_id` and, in a Workspace account, its classification labels.
- **A deleted message has no case.** The code deletes its row, and the history that the cases were recorded from held no deleted message.
- **What was deleted is lost when the history is too old.** When the history no longer reaches back to the position, the messages are listed again, and the list says which exist and not which are gone.
- **Spam and the trash are not listed.** A message that is in spam or the trash when every message is listed, on the first collection or when the history is too old, is collected only when a record of the history names it later.
- **The labels of a deleted message stay,** as rows of `message_labels`.
- **A deletion needs a row to delete.** Into a table that is still empty, the row that marks a deletion is written as a row itself.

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
- **`run`** collects the mailbox twice. The first collection reads each message with a request of its own, so `--since` keeps a large mailbox within the hour: only messages received after that day are read. A day without a time is a day in UTC.
- **After an hour** the token is refused. For 24 hours, "Refresh access token" in step 2 of the Playground gives a new one.
- **To withdraw the access,** remove "Google OAuth 2.0 Playground" at <https://myaccount.google.com/permissions>.

A token that lasts longer needs an OAuth client of our own and its refresh token. Nothing here exchanges a refresh token, so a collection has to finish within the hour.
