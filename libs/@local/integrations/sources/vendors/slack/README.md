# Slack

Collects the public channels, the users and the user groups of one Slack workspace over Slack's Web API. It does not collect messages yet.

Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

This describes `source.v1.yaml`: 4 tables, 109 columns and 6 references. It has not run against a workspace.

| Table              | Read from                           | Key                        | Refers to          |
| ------------------ | ----------------------------------- | -------------------------- | ------------------ |
| `channels`         | the method `conversations.list`     | `id`                       | users              |
| `users`            | the method `users.list`             | `id`                       |                    |
| `user_groups`      | the method `usergroups.list`        | `id`                       | users              |
| `user_group_users` | one row per user id of a user group | `user_group_id`, `user_id` | user groups, users |

## Where the columns come from

Slack publishes no description of its API in one file, so `describe.py` builds one. It is the second file of this folder that a person wrote, beside `vendor.yaml`. For each method that `vendor.yaml` names as a table it reads two files that Slack publishes:

| File                                                  | Gives                                                                                  |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------- |
| The method's description, on `docs.slack.dev`         | The parameters, and the list of the answer. An object is only named: `conversation`.   |
| The method's recorded answer, in Slack's SDK for Java | The fields of that object, as the live API returned them, with placeholders as values. |

- **Both are found by the method's name,** which is also the table's `path`.
- **Neither file is kept.** The pin step downloads them and writes the description they give, as for every vendor.
- **A type is the type of a recorded value.** Nothing says whether a field can be null, so every column but the key can be.
- **A change at Slack is found as for every vendor.** `check --live` builds the description again from what Slack publishes now. Slack's SDK records a new field of an answer within days.
- **A field that leaves the recorded answer is a hint.** The recording can change without the API changing.

## Limits

- **Public channels only.** The list of channels returns the other kinds only when it is asked for them, and the token then needs the scopes for them.
- **Every list is read in full on every collection.** Slack has no list that can be asked for changed rows.
- **A user's profile is one column.** `profile` holds the email address, the display name and the title as JSON.
- **A deleted channel is absent from the list,** and its row stays. An archived channel, a deactivated user and a disabled user group stay in their lists and are marked.
