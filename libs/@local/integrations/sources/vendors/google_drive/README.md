# Google Drive

Collects the Drive of one Google account over the Drive REST API: its files, who has access to them, their comments, revisions and access requests. Docs, Sheets, Slides, folders, shortcuts and uploaded files are all files. It does not collect what a file contains.

Every table with its columns, and a diagram of how the tables refer to each other, is in [tables.md](tables.md). That page is generated from the source file.

It has run against one private Drive, for 30 files. The token is made as the [Gmail README](../gmail/README.md#running-against-a-mailbox) says, with the scope `drive.readonly`.

## Limits

Users and access:

- **`users` does not hold everyone.** It holds the people who own, changed or shared a file. A person who only has access is in `permissions`, with name and email, and not in `users`.
- **`permissions` does not refer to `users`.** For a person, its `id` is the `permission_id` of `users`, so the two join by value where the person is in `users`. Access can also go to anyone with the link, a domain or a group, which are no users.
- **A hidden sharing list gives no rows.** For a file that the account may read and not share, Drive refuses the sharing list and the access requests. `file_owners` still names the owner.
- **A group or a domain with access is one row.** Who is in it is not collected.
- **The author of a comment is a display name.** Drive gives no id, so a comment refers to no user.

Collecting:

- **Every file is listed on every collection.** Drive's change log is not read yet.
- **The files of shared drives are not read,** only those of "My Drive" and "Shared with me".
- **The replies of a comment** are inside the comment, in its column `replies`.
