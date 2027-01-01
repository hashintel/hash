# Google Drive

Collects the Drive of one Google account over the Drive REST API: its files, their owners and folders, the people they name, and its shared drives. Docs, Sheets, Slides, folders, shortcuts and uploaded files are all files. It does not collect what a file contains.

Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

## Tables

This describes `source.v1.yaml`: 5 tables, 91 columns and 11 references.

| Table          | Read from                                              | Key                    | Refers to            |
| -------------- | ------------------------------------------------------ | ---------------------- | -------------------- |
| `drives`       | the list `/drive/v3/drives`                            | `id`                   |                      |
| `files`        | `feed.py`: the list of files, and later the change log | `id`                   | drives, files, users |
| `users`        | every user object inside a file                        | `permission_id`        |                      |
| `file_parents` | one row per folder of a file                           | `file_id`, `parent_id` | files                |
| `file_owners`  | one row per owner of a file                            | `file_id`, `user_id`   | files, users         |

The list of files has run against one private Drive, and the cases hold the recorded answers for 65 of its files. The change log of that Drive was read once, for a case: after one file was renamed, one was moved to the trash, one was deleted for good and one was only opened. [Unproven](#unproven) says what is still open. The token is made as the [Gmail README](../gmail/README.md#running-against-a-mailbox) says, with the scope `drive.readonly`.

## Changes

`feed.py` finds the files to write. Drive keeps a change log of an account, which is read from a token.

- **The first collection lists every file.** Before that it asks Drive where the change log ends, so that a change during the listing is in the log that the next collection reads. It keeps that token.
- **A later collection reads the change log from the kept token,** and keeps the token that the log ends with. It lists no file. An entry of the log holds its file whole, so no file is read by its id.
- **A changed file is written again,** as a row of `files`. Its rows of `file_parents`, `file_owners` and `users` are written as for a listed file.
- **A trashed file is a changed file.** Its row says so in `trashed`. The first collection lists the trashed files as well.
- **A removed file is recorded as a delete row:** a row of `files` that holds the file's `id` and marks it in `deleted`. Drive calls a file removed when it was deleted for good, or when the account can no longer see it.
- **`drives` is read whole on every collection.**

## What is not collected

- **`permissions`, `comments`, `revisions` and `access_proposals`** are defined in `vendor.yaml` and listed under `skip`. Each is one request per file that a collection reads, which is every file for the first one.
- **They cannot be collected as they are defined.** Each is a list that is read per row of `files`. Such a list needs a parent that is a list itself, and `files` is taken out of the items of `file_changes` by a function.
- **A permission that is removed would keep its row.** Who has access to a file is in the column `permissions` of `files`, which is written whole each time the file is written.
- **Drive refuses some of these lists,** which the settings name so that a refusal is no failure: the sharing of a file that the account may read and not share, the revisions of a folder, and the access requests of a file that the account does not own.

**One column,** `files.client_encryption_details`, is listed there as well. It is for what an app needs to decrypt a file, and can hold a token for the service that keeps the file's key.

Not defined either:

- **The files of shared drives.** Neither their list nor their change log is read.
- **Approvals, labels, the activity of a Drive and what a file contains.** Each is one request per file, another API, or no rows: a file is downloaded, and a Google Doc is exported, up to 10 MB.

## Access

- **One account's Drive per token.** Reading the Drive of every person of a company needs a service account that a Workspace admin lets act as each person.
- **`drive.readonly` is a restricted scope.** An app offered to other companies needs Google's yearly security assessment. Use inside our own organization does not.

## Limits

Users and access:

- **`users` does not hold everyone.** It holds the people who own, changed or shared a file. A person who only has access is in the column `permissions` of `files`, with name and email, and not in `users`.
- **A group or a domain with access is one entry of the column `permissions`.** Who is in it is not collected.

Collecting:

- **The link rows of a removed file stay,** in `file_parents` and `file_owners`. Only `files` gets a delete row.
- **A file that is moved keeps the row of its old folder** in `file_parents`, and a former owner keeps the row in `file_owners`. The change log gives a file as it is now, and not what left it. The columns `parent_id` and `owner_id` of `files` hold the current folder and owner only.
- **`parent_id` can name a folder that has no row,** because the account does not see every folder.
- **A delete row needs a row to delete.** Into a table that is still empty, the row that marks a deletion is written as a row itself.
- **The files of shared drives are not read,** neither by the list nor by the change log. Both are read as the account's own: "My Drive" and "Shared with me".
- **A later collection holds the entries of the change log in memory** until the log ends, each with its file. Of several entries for one file, the last one counts.
- **A token that Drive refuses fails the collection.** Drive says that a token does not expire, so nothing lists the files again.

## Unproven

One answer of the change log is recorded, with four entries. The case `file-changed-trashed-and-removed` shows that a renamed file and a trashed file are each an entry with the file, that a file which was deleted for good is an entry that says `removed`, and that a file which was only opened is an entry as well.

- **That the file of an entry has every field that the list gives.** Both are asked for with `fields=*`. The one file that the recorded answers hold both ways has the same 39 fields in each.
- **What Drive calls removed,** beyond a file that was deleted for good. That a file which the account can no longer see is removed is what Drive says. A file that moves to a shared drive leaves what the list holds, and nothing shows how the log says so.
- **Which other changes are an entry of the log.** A change to who has access or a comment may or may not be one. The columns of `files` are as current as the log says.
- **Whether the log names a file more than once.** In the recorded answer, a file that was created, opened and renamed since the token has one entry. The code takes the last entry.
