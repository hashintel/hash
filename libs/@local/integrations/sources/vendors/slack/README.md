# Slack

Collects the public channels and the users of one Slack workspace over Slack's Web API, and the messages of the channels that the bot is a member of, with the replies of their threads.

Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

## Tables

This describes `source.v1.yaml`: 3 tables, 116 columns and 5 references. It has run against one Slack developer sandbox: 9 channels, 10 users, and the 81 messages of 4 channels with their 34 replies, in 20 requests.

| Table      | Read from                                                                                   | Key                | Refers to                 |
| ---------- | ------------------------------------------------------------------------------------------- | ------------------ | ------------------------- |
| `channels` | the method `conversations.list`                                                             | `id`               | users                     |
| `users`    | the method `users.list`                                                                     | `id`               |                           |
| `messages` | `conversations.history` per channel and `conversations.replies` per thread, by `history.py` | `channel_id`, `ts` | channels, users, messages |

## The text of a message

- **`text` is Slack's own text, or the text of the message's blocks when Slack's is empty.** An app can post a message as blocks alone. `history.py` then joins what is written in the blocks, a line for each piece, and leaves pictures and buttons out.
- **The blocks are not collected,** and neither is `root`, the copy of a thread's first message in a reply that was also sent to the channel. Slack gives a block a new ID in each answer, so the same message would differ from one collection to the next.
- **The reactions of a message and the list of the users who replied are not collected.** Slack returns both in an order that changes with the request, so the same message would differ from one collection to the next. The count of replies, the count of the users who replied and the time of the latest reply are columns.

## Where the columns come from

Slack publishes no description of its API in one file, so `describe.py` builds one. A person wrote it, as `vendor.yaml` and `history.py`. For each method that `vendor.yaml` names as a table, and for the method that `history.py` reads, it reads two files that Slack publishes:

| File                                                  | Gives                                                                                  |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The method's description, on `docs.slack.dev`         | The parameters, and the list of the answer. An object is only named: `conversation`.   |
| The method's recorded answer, in Slack's SDK for Java | The fields of that object, as the live API returned them, with placeholders as values. |

- **Both are found by the method's name,** which is also the table's `path`.
- **Neither file is kept.** The pin step downloads them and writes the description they give, as for every vendor.
- **A type is the type of a recorded value.** Nothing says whether a field can be null, so every column but the key can be.
- **A change at Slack is found as for every vendor.** `check --live` builds the description again from what Slack publishes now.
- **A field that leaves the recorded answer is a hint.** The recording can change without the API changing.

## Changes

Slack cannot be asked what changed. `history.py` keeps a position for each channel in dlt's state: the time at which the channel's last collection began, less a minute for the difference between this clock and Slack's.

| A collection reads, per channel | When                                   |
| ------------------------------- | -------------------------------------- |
| Nothing                         | The bot is not a member of the channel |
| The whole history               | The channel has no position yet        |
| What is newer than the position | Always, from the second collection on  |
| The last 30 days again          | Always, from the second collection on  |

- **The position finds new messages.** It is kept per channel, so a channel that the bot joins later is read from its start.
- **The 30 days find what happened to a message that is already held.** A reply to a message is not in the channel's history. It only shows on the message, as its count of replies and the time of its latest reply. An edit shows on the message too, and a deleted message is no longer returned.
- **A thread is read when its message says that its latest reply is newer than the position.** It is then read in full, and its replies are rows of `messages` that name their message by `thread_ts`. On a channel's first collection every thread is read.
- **The position is when the collection began, not the newest row it read.** A channel is read in many requests: its history, and then one thread after the other. A reply that arrives in a thread after the history was read is not read by that collection, and a later thread can give a row that is newer than it. A position at that row would tell the next collection that the thread has nothing new, and the reply would stay unread until the thread gets another one. Nothing that a collection missed is older than its start.
- **A thread that got a reply while its channel was read is read again by the next collection.** That is what the position at the start costs.
- **A row that is read again is written again.** In a local run it replaces the row that is held. The source itself replaces nothing.
- **A request that Slack refuses fails the collection.** Slack refuses with the status 200 and `ok: false`. `history.py` checks its own requests, and `failed` in `vendor.yaml` names that answer for the three lists.

What each version finds:

|                                       | Version 1: collecting on a schedule | Version 2: with Slack's Events API                   |
| ------------------------------------- | ----------------------------------- | ---------------------------------------------------- |
| A new message                         | The position of its channel         | The position, as before                              |
| A reply, an edit, a deletion: 30 days | The 30 days that are read again     | An event, as it happens                              |
| The same on a message that is older   | Not found                           | An event, as it happens                              |
| The 30 days that are read again       | On every collection                 | A few days, or less often, to repair what was missed |

- **The second version keeps the position.** It is still how a first collection, a new channel and a gap are read.
- **The second version keeps a short time that is read again.** Slack sends a failed event again for about five minutes, or for a day when delayed events are turned on, and cannot be asked for past events, so an event that was missed is found by reading again.
- **The 30 days is one number in `history.py`.** With 0 nothing is read again.

## What is not collected

`vendor.yaml` defines `user_groups` and `user_group_users` and lists them under `skip`.

- **User groups are a feature of Slack's paid plans.** On another plan their list answers `ok: false`, and such an answer fails every table of a collection.
- **They have never been collected with data.** The sandbox has no user group, so their rows and their five references are unproven.
- **Collecting them needs the scope `usergroups:read`** and a workspace with a user group that has members.

Not defined either:

- **The members of a channel.** By pull it is one request per channel on every collection.
- **Private channels and direct messages.** They need further scopes and a decision of their own.
- **Reactions, files, pins and bookmarks as tables.** Files are a column of a message, and reactions are not collected. Pins and bookmarks are one request per channel.

## Limits

- **A refused request is recognised by its text.** `failed` names the status 200 and the text `"ok":false`, as Slack writes a refusal today. Slack documents the field `ok`, and not how an answer is written.
- **What happens to a reply is found only when its thread gets a new reply.** An edit of a reply or its deletion does not show on the message, so the thread is not read again for it.
- **What happens to a message that is older than 30 days is not found:** a reply to it, an edit or its deletion.
- **A deleted message is not removed.** It is a row that the last collection of its channel did not write again, within the 30 days. A reply is only written when its thread is read, so the deletion of a reply cannot be derived this way.
- **The first collection reads the whole history of a channel.** It cannot be given a date to start from.
- **No direct messages,** and no channel that the bot is not a member of.
- **On an Enterprise workspace only the id of `enterprise_user` is a column.** Every user of the sandbox has that object.

- **Public channels only.** The list of channels returns the other kinds only when it is asked for them, and the token then needs the scopes for them.
- **Every list is read in full on every collection.** Slack has no list that can be asked for changed rows.
- **A user's profile is one column.** `profile` holds the display name and the title as JSON. The email address is in it only when the app has the scope `users:read.email`, which the source does not ask for.
- **A deleted channel is expected to be absent from the list,** which is not tested, and its row stays. An archived channel and a deactivated user stay in their lists and are marked.

## What the run showed

- **Every field of the real answers is declared, with the declared type.** The sandbox returned 31 of the 54 fields of a channel, 21 of the 27 of a user and 30 of the 36 of a profile, and no other.
- **One field was null,** a channel's `parent_conversation`. The recorded answer never shows a null.
- **The reference from a channel to its creator found its user** for all 9 channels. The references from a message to its channel and to its user found their rows for all 115 messages and replies, and each of the 34 replies found its message and that message's user.
- **The 81 messages are those of the 4 channels the bot is in,** read in 4 requests. Their 13 threads were read in 13 more, and each gave as many replies as its message counts. A message came with 18 of the 37 fields that are declared, and no other.
- **Each of the 4 channels has its position.**
- **The second collection reads the three lists again, and 60 of the 81 messages:** those of the last 30 days. The 21 older ones are not read again, and no thread is, since none has a new reply.
- **Each table collected alone gives the rows of the whole.**

A later collection, after a person wrote in the sandbox:

- **A reply in a thread, a reply that starts a thread and a new message were found,** and the two messages count their new reply.
- **Only the three threads with a new reply were read again,** in 3 requests beside the 4 for the channels.
- **A reply that was also sent to the channel is one row.** It is in the history of the channel and in its thread.
- **A reply to a message that is older than 30 days was not found,** as the limits say. Slack holds it, and the message is still held with one reply fewer than it has.
- **A message that was written and deleted between two collections left nothing.**
- **An edit and a reaction on messages of the last 30 days were found** by the next collection, in the 4 requests for the channels. The edited message has its new text and is marked as edited.
- **A deleted message stayed as a row, and no later collection wrote it again.** Of the messages of the last 30 days it was the only one that the latest collection did not write. That is how its deletion can be derived after collecting.
- **A token that Slack refuses failed the collection at its first request,** with the reason `invalid_auth`. Before `failed` was set, such a collection ended without rows and without a failure.

## Running against a workspace

The token is the bot token of an app that is installed in the workspace. It starts with `xoxb-`.

```sh
SLACK_TOKEN=... uv run sources.py run slack --secret-from SLACK_TOKEN
```

- **The app needs three scopes** for these tables: `channels:read`, `channels:history` and `users:read`.
- **Who creates the app decides its limits.** An app that is created in the workspace it is installed in gets Slack's normal limits. An app that is created elsewhere, is not in Slack's Marketplace and was installed after 29 May 2025 gets 1 request a minute and 15 messages a request on the history of a channel. So for another company's workspace, that company creates the app and hands over its token. How this is set up for a customer is not decided.
- **The bot reads the messages of a channel only as its member.** `/invite` adds it to a channel.
- **Slack's API terms restrict an app offered to other companies** from exporting the messages of a workspace in bulk. A legal check is needed before customers use it.
- **A scope that is added later is not on the token** until the app is installed again.
- **`auth.test` says which scopes a token has,** in the header `x-oauth-scopes` of its answer.
- **A token that Slack refuses, or one without a scope, fails the collection** with the request and Slack's reason, such as `invalid_auth` or `missing_scope`.
