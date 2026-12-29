# HASH Integration Sources

The translation layer between arbitrary APIs and stable, predictable tables. [dlt](https://dlthub.com) does the fetching. This folder adds a declared schema that is generated from the vendor's own API description, checked for changes, and safe to join.

The work ends at the tables. It transforms nothing and creates no entities. A vendor can state which entity types its tables are mapped to, under [Entity types](#entity-types).

Each vendor has a README that says what is collected, how changes are found and what is left out, and one generated page with a diagram of its tables and every column:

| Vendor       | API     | Collects                                                 | About                                    | Tables                                      |
| ------------ | ------- | -------------------------------------------------------- | ---------------------------------------- | ------------------------------------------- |
| Linear       | GraphQL | A workspace                                              | [README](vendors/linear/README.md)       | [tables.md](vendors/linear/tables.md)       |
| GitHub       | REST    | A repository and its organization                        | [README](vendors/github/README.md)       | [tables.md](vendors/github/tables.md)       |
| Gmail        | REST    | The metadata of a mailbox, without the body of a message | [README](vendors/gmail/README.md)        | [tables.md](vendors/gmail/tables.md)        |
| Google Drive | REST    | The Drive of an account, without what a file contains    | [README](vendors/google_drive/README.md) | [tables.md](vendors/google_drive/tables.md) |
| Notion       | REST    | A workspace: its pages and their blocks                  | [README](vendors/notion/README.md)       | [tables.md](vendors/notion/tables.md)       |
| Slack        | REST    | A workspace: channels, users and messages                | [README](vendors/slack/README.md)        | [tables.md](vendors/slack/tables.md)        |

## What it guarantees

- **A stable schema.** Every column is declared with its type before any data arrives.
- **Changes are detected.** One command compares the schema with what the vendor publishes today.
- **Joins will work.** A reference names a column on each side, and a check confirms that both exist and have the same type.
- **The hierarchy is known.** The file states which table must be fetched to get another.

## How it works

```mermaid
flowchart LR
  A["Vendor's API description<br>GraphQL schema or OpenAPI"] --> G[Generate]
  B["vendor.yaml<br>written by hand"] --> G
  G --> S["Source file<br>declared schema, versioned"]
  S --> D["dlt<br>fetch, cursors, load"]
  D --> T[Stable tables]
```

- **Tables, columns and types:** from the vendor's GraphQL schema or OpenAPI file.
- **No OpenAPI file:** another format is converted first, as for Google's Discovery documents.
- **No description in one file:** a Python file of the vendor's folder builds one from what the vendor does publish, as for Slack. Everything after the pin step reads it like any other.
- **`vendor.yaml`:** the one file a person writes. It holds what the description does not state, such as the API address, how the key is sent, the field that holds the last change, and what to leave out.
- **The source file:** generated from both. It is versioned and never edited by hand.
- **Fetching, paging, cursors and loading:** dlt.

How much is written by hand depends on the API. A GraphQL schema states the tables and how they relate, so Linear's `vendor.yaml` holds only basic settings. An OpenAPI file states neither, so GitHub's also names the tables and some references.

Left alone, dlt writes every field a response holds and gives a nested object a table with keys that dlt invents. The fetchers of this folder hand dlt rows of the declared columns only, with the vendor's ids as keys. That is what makes the declared references hold.

## Adding a source

Every step is a command of `sources.py` and is the same for every vendor. `uv run` installs what it needs, in the versions that the repository's `uv.lock` holds. Run it from this folder.

| Step         | Done by  | Command                                          | Result                                                           |
| ------------ | -------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| 1. Settings  | a person |                                                  | `vendors/<name>/vendor.yaml`                                     |
| 2. Pin       | script   | `uv run sources.py pin <name>`                   | The vendor's API description, in the vendor's folder             |
| 3. Inventory | script   | `uv run sources.py inventory <name>`             | `inventory.json`: everything the API offers                      |
| 4. Choose    | a person |                                                  | `vendor.yaml`: what to collect and what to leave out             |
| 5. Generate  | script   | `uv run sources.py generate <name>`              | `source.v1.yaml`                                                 |
| 6. Check     | script   | `uv run sources.py check <name>`                 | A report of what differs from the vendor's description           |
| 7. Tables    | script   | `uv run sources.py tables <name>`                | `tables.md`: the tables of the source file, for a person to read |
| 8. Run       | script   | `uv run sources.py run <name> --secret-from VAR` | Two collections into a local DuckDB file, and checks of the data |

- **`vendor.yaml` is the only file a person writes.** A vendor with something that no setting can describe also has Python of its own: Gmail for its history of changes and for the people that a message names, Google Drive for its change log, Notion for the blocks below a page, Slack for its API description and for the messages of a channel.
- **Everything else in the folder is generated** and never edited by hand.
- **Steps 2 to 7 need no key.** Step 8 calls the vendor's API with a real key and runs locally.
- **Collecting reads the source file and not `vendor.yaml`.** A tenant brings the rest: a secret, the values that fill placeholders such as `{owner}`, and where to start.
- **In step 4** a person names the tables to leave out under `skip`. A single column can be left out there as well, as `table.column`. For a REST source a person also names the tables and declares the references.

## Choosing how a table is filled

For a REST vendor a person names each table in `vendor.yaml` and says how it is filled. Start from the shape the data arrives in. For a GraphQL vendor nothing is chosen: every type with its own list is a table, and the schema states the references.

| The data arrives as                                   | The table you want                             | Setting                | Example                                      |
| ----------------------------------------------------- | ---------------------------------------------- | ---------------------- | -------------------------------------------- |
| A list                                                | One row per item                               | `path`                 | GitHub's issues                              |
| A list that exists once per row of a parent           | One row per item, tied to its parent           | `path` with `parent`   | The reviews of each pull request             |
| An object inside other rows                           | One row per object, however often it appears   | `item` with `embedded` | The user inside an issue is a row of `users` |
| An array on a row, of other rows or their ids         | A table between the two                        | `link`                 | The labels of an issue are `issue_labels`    |
| A list of full records that are rows of another table | A table between the two, and that table filled | `rows_of`              | The members of a team are users              |
| Something that no setting can describe                | The items that code yields                     | `python`               | Gmail's history of changes                   |

Three of them make a relation, and they differ in where the other row sits:

|                 | `embedded`                                             | `link`                                  | `rows_of`                                              |
| --------------- | ------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------ |
| What comes back | One full object in a field of a row                    | An array in a field of a row            | A list of its own, of full records                     |
| Looks like      | `issue.user = { id: 42, login: … }`                    | `issue.labels = [{ id: 7 }, { id: 9 }]` | `/teams/{team}/members` returns users                  |
| Relation        | Many to one                                            | Many to many                            | Many to many, or a set of ids without a parent         |
| What is written | A column `user_id` on the row, and the user in `users` | A table with two ids per row            | A table with two ids per row, and the users in `users` |

One object in a field is `embedded`, several in a field are a `link`, and several in a list of their own are `rows_of`.

A Python function fills a table in one of two ways:

- **By itself, for another table.** It yields items that another table is read from, one request per item. Gmail's `message_ids` is such a list, and it is not stored. Drive's `file_changes` is one as well. Its items hold the files already, so a second function takes the file out of each item, below it and without a request.
- **Below a parent, with `parent` and `item`.** It yields the rows of the table for one row of the parent, and `item` names their type in the vendor's description. Notion's `blocks` are read this way, because the children of a block are read level by level and dlt's REST source reads no list per row of itself. The loop is in the vendor's file. The shared code only attaches the function below the parent, as a dlt transformer. Where the description has no type for the rows, `added` names all their columns and `item` is left out: Gmail's `contacts` are read from the headers of a message this way.

The other settings of a table create nothing. They adjust how a table is read or what it holds:

| Setting           | Use it when                                                         | Example                                      |
| ----------------- | ------------------------------------------------------------------- | -------------------------------------------- |
| `from_parent`     | A row does not hold which parent it belongs to                      | A team member gets `team_id`                 |
| `key`             | The key is not the identifier, or is made of several columns        | `[team_id, user_id]`                         |
| `columns`         | A value sits deeper inside an item and should be a column           | Gmail's `subject`, from the list of headers  |
| `params`          | Every request of the list needs fixed parameters                    | Drive's `fields: "*"`                        |
| `cursor`, `order` | The list has no parameter and no sort for changed rows              | GitHub's issue events                        |
| `deletes`         | Another list says which rows are gone                               | Gmail's deleted messages                     |
| `refused`         | The API refuses the list for some rows that the tenant may read     | The sharing list of a Drive file             |
| `fetch_only`      | The list is only read for another table                             | Gmail's list of changed message ids          |
| `item`            | The description gives the rows of the list a choice of types        | Notion's search: pages and data sources      |
| `method`, `body`  | The list is read with a `POST` request that has a JSON body         | Notion's search                              |
| `paginator`       | The list is paged in another way than the connection says           | Notion's search takes its cursor in the body |
| `payload`         | Each row holds its own part under the key that a field names        | A Notion block of the type `paragraph`       |
| `added`           | The table's Python function adds a value that the API does not have | The position of a Notion block               |

Three settings of `connection` name an answer of the vendor, by its status code and a text it holds, and say what it means for every request. `refused`, above, does the same for one table:

| Setting     | The answer says                                                 | What the collection does                                                      | Example                              |
| ----------- | --------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------ |
| `absent`    | The row of the parent is gone since it was collected            | Takes no rows from the answer and goes on                                     | GitHub's 404 for a team that is gone |
| `failed`    | The request failed, with a status code that says it went well   | Fails                                                                         | Slack's 200 with `"ok":false`        |
| `throttled` | There were too many requests, with another status code than 429 | Sends the request again after a wait, and fails when the attempts are used up | Gmail's 403 with `rateLimitExceeded` |

- **Sending a request again is dlt's.** dlt does it by itself when the answer has the status 429 or a 5xx one, and `throttled` names more such answers. By default it makes 5 attempts, with waits of 1, 2, 4 and 8 seconds, or with the wait that the answer's `Retry-After` header names. The numbers are dlt's settings `request_max_attempts`, `request_backoff_factor` and `request_max_retry_delay`, and they hold for every vendor.
- **After the last attempt the collection fails,** as after any request that the vendor refuses: with the status code and the address of the request.
- **An answer with the same status code that no setting names fails at once.**
- **A vendor's Python file sends its requests with the `session` of the client settings it is given.** That is what makes `throttled` hold for them too.

`kinds/rest/vendor.schema.yaml` has every setting with the kind of its value and an example.

## Selecting what to collect

A tenant does not have to collect everything. A selection says which rows are stored.

```sh
uv run sources.py tree github
```

This prints the tree of a source file. A table sits at the top when it has its own list, below the table it is read per row of, or below the table whose rows it arrives inside:

```text
issues
  issues/users                    inside the rows of the table above
  issues/issue_labels             inside the rows of the table above
pull_requests
  pull_requests/pull_request_reviews   per row of the table above
```

- **A selection ticks nodes of that tree,** each by its path.
- **A tick means the rows are stored.**
- **Whatever sits above a ticked node is fetched,** because it has to be. It is stored only when it is ticked too.
- **A reference never changes what is fetched.** The id is always in the row. The row it points at is stored only when its node is ticked.
- **`users` has one node below every table that carries users.** Each is a separate choice, and all of them write into the one `users` table.

A selection file names the vendor, the version of the source file, and the paths. YAML and JSON are both read:

```yaml
source: github
version: 1
select:
  - issues
  - issues/users
  - pull_requests/pull_request_reviews
```

Here pull requests are fetched and not stored, because the reviews hang off them.

```sh
uv run sources.py run github --secret-from GITHUB_TOKEN --selection my-selection.yaml
uv run sources.py run github --secret-from GITHUB_TOKEN --select issues,issues/users
```

A path that is not in the tree is refused. Without a selection, everything is collected.

## Collecting as a stage of a run

`sources.py collect --secret-from VAR` is the step for production. [`hash-integrations-run`](../run/README.md#what-a-stage-is-given) starts it and does everything in S3.

- It goes on from the cursors in the folder it is given, and writes only the rows of this collection, as Parquet files in a folder per table. A row that the vendor returns again is written again.
- If one table fails, the collection fails. The cursors of all tables move together.
- It fails for good on a selection that is not valid, on a value of the wrong type, and on a required value that is missing. After any other failure it can run again.
- An object or a list in a text column is kept as its JSON text.

## References

A reference says that a column of one table holds the key of a row of another table: `issues.assignee_id` holds a `users.id`. Later joins are built from references.

- **GraphQL:** every reference is generated from the schema.
- **REST:** some follow from how the tables are filled, and the rest are declared in `vendor.yaml`. A declared reference can use any column: a GitHub comment names its issue by the issue's address, so the reference is from `issue_comments.issue_url` to `issues.url`.

## Entity types

A `types` block in `vendor.yaml` states which entity types a vendor's tables are mapped to. Linear's, shortened:

```yaml
types:
  property_types:
    https://hash.ai/@linear/types/property-type/identifier/v/1:
      title: Identifier
      description: The identifier Linear shows for an issue, such as BE-1332.
      data_type: https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1
  link_types:
    https://hash.ai/@linear/types/entity-type/has-assignee/v/1:
      title: Has Assignee
      description: The user an issue is assigned to.
  entity_types:
    https://hash.ai/@linear/types/entity-type/issue/v/1:
      title: Issue
      description: An issue of a Linear workspace.
      table: issues
      key: [id]
      properties:
        https://hash.ai/@h/types/property-type/title/v/1: title
        https://hash.ai/@linear/types/property-type/identifier/v/1: identifier
      links:
        - type: https://hash.ai/@linear/types/entity-type/has-assignee/v/1
          column: assignee_id
          to: https://hash.ai/@linear/types/entity-type/user/v/1
```

- **Every type is named by its whole address.** A type that the block defines is new. Any other address names a type that exists, such as the title above.
- **A property is the address of a property type and the column that holds its value.**
- **A link says which column holds the key of the entity it links to,** and which entity type that is. The type alone says that an issue can have an assignee. The column says which user it is for one issue.
- **A link to an entity whose key has several columns names all of them,** as `columns`. A Slack message is told apart by its channel and its time, so a reply names its thread with `columns: [channel_id, thread_ts]`.
- **A link whose rows are in a table of their own names that table and both of its columns.** The labels of a GitHub issue are the rows of `issue_labels`:

  ```yaml
  - type: https://hash.ai/@github/types/entity-type/has-label/v/1
    table: issue_labels
    left: issue_id
    right: label_id
    to: https://hash.ai/@github/types/entity-type/label/v/1
  ```

- **The types of a vendor live in a web of the vendor,** such as `@linear`.

```sh
uv run sources.py types linear
```

This prints the property types, the link types and the entity types in the form the Graph takes, without the tables and columns. Nothing is stored, so the output cannot fall behind the block. The step refuses a block that does not fit the newest source file:

- **The table exists,** and `key` is its key.
- **Every column exists.** A new property type has a data type that the column's type fits. A json column is kept whole, as an object: the `properties` of a Notion page are one property of the page.
- **Every link is a reference of the table,** from its column to the table of the entity type it links to. A link with a table of its own is two references of that table, one to each side.

`common/types.schema.yaml` has every setting of the block. The check on the definitions runs the same checks. Nothing registers the types with the Graph, and nothing makes entities from rows.

### A dbt project from the block

```sh
uv run sources.py dbt linear --to /path/to/an/empty/folder
```

This writes the block as a dbt project in the form the `hash_projection` package reads. Building the project is what makes entities and links from the tables. The project is stored nowhere in this folder, so it cannot fall behind the block.

- **A staging model per table** that the block reads, with the columns the block names. Only a staging model reads a table of the source file.
- **A model per entity type,** with its key and the property type and data type of each column.
- **A model per link,** which joins the models of both entity types by the reference's columns. A row has the key of each end, so a link whose other end is not collected has no row. A link to the same entity type has no row from an entity to itself, as a Slack message that starts a thread names itself as the thread.
- **The two lists and the three outputs** that the package asks for.

The step refuses a block that the check on the definitions finds an issue in: one that does not fit the newest source file, a property type whose data type is not known or does not fit its column, a column that holds two properties, a table of links whose key is not its two columns, and two models of one name. Nothing here runs dbt.

## Tests

There are five checks. Three of them need no key, and one command runs those:

```sh
uv run sources.py test
uv run sources.py test --live
```

- **`test` runs the check on the definitions and the cases,** and calls no API. It exits with 1 when one of them finds something.
- **`--live` adds the check against what each vendor publishes now.** It needs no key and it needs the network, and it finds a change at a vendor, which is no fault of a change here.
- **CI also runs the repository's ruff, formatter and ty on this folder.** The root `pyproject.toml` names the rules that do not apply here, each with its reason: the code prints, builds SQL from the names of source files, and reads JSON as it comes.
- **CI runs the first** for every change to this folder, as the task `test:unit` of the package `hash-integrations-sources`. There each vendor and each case is a test of its own: `turbo run test:unit --filter hash-integrations-sources`, or `uv run pytest .` in this folder, and `uv run pytest . --live` with the live check.

### On the definitions

```sh
uv run sources.py check linear
uv run sources.py check
```

Without a name it checks every vendor. It needs no key and calls no API. It generates the source file again in memory and compares the result with the file. It exits with 1 on a breaking difference or an issue.

It ensures:

- **Every column exists at the vendor,** with the declared type and nullability, and is not deprecated.
- **Every reference lines up.** The referenced table exists, the column on each side exists, and both columns have the same type.
- **The file is current, byte for byte.** Generating again writes the very same file. A source file records the digests of the three files it was generated from, so the check tells two cases apart:
  - **Those files are the same and the bytes differ:** the generator has changed. This is how a change to the shared code is kept from altering the source file of a vendor it was not meant for.
  - **One of those files has changed:** the newest version has to be what the generate step writes now. A change that leaves what is collected the same, such as a comment in `vendor.yaml` or fields that the vendor's description lists in another order, is an issue until the generate step runs again. It writes the newest version again in place and makes no new one.
- **A selection is followed.** Every node is selected by itself, and then all together. For each, the lists that dlt would read and the tables it would store must be the ones the source file states.
- **The tables hold by themselves.** A key column exists and cannot be null, a label names one reference of its table, and every name is the one dlt writes.
- **The inventory is current.** The inventory step is run again in memory and compared with `inventory.json`, so a change to that step shows.
- **What cannot be generated is refused with a message.** A vendor's `refusals.yaml` lists changes to its settings and its description that no source file can be made from. Each has to end with the message it names, and not with a source file or an error of the code.
- **What is wrong with a `types` block is found.** A vendor's `faults.yaml` lists changes to its `types` block that the check has to find. Each has to give the issue it names.

One of the vendors it checks is made up and is part of the tests. [`tests/example`](tests/example/README.md) is the API of a library, written by hand with one case of each shape that the generate step handles. Its source file is small enough to read, so a change to the shared code that alters a result shows there as a short difference. Its [`refusals.yaml`](tests/example/refusals.yaml) holds the cases that the generate step has to refuse. Its [`faults.yaml`](tests/example/faults.yaml) holds the cases that the check on a `types` block has to find.

It does not ensure:

- **That the API returns what its description says.**
- **That the values of a reference match.** Two text columns that never hold the same values pass.
- **Anything about data,** or that a key can read a table.

### Against the vendor's live description

```sh
uv run sources.py check --live
```

The same check, against what the vendor publishes today. It needs no key and changes no file. This is how a change in an API is detected:

```text
linear/source.v1.yaml: 633 columns of 29 tables against what the vendor publishes now: 2 breaking and 1 additive differences, 0 issues
  breaking  issues.estimate removed
  breaking  issues.title can now be null
  additive  issues.simulated_field added
```

- **Additive:** rows collected with the current version still fit. A new table, a new column that can be null, a new reference.
- **Breaking:** everything else.
- **To take a change over,** run the steps again from `pin`. `generate` writes the next version beside the old one.
- **`--version`** checks an older version, which shows whether an integration that still uses it is affected.

### On real data

```sh
LINEAR_API_KEY=... uv run sources.py run linear --secret-from LINEAR_API_KEY
```

It needs a real key and is run locally, not in CI. It collects twice into a local DuckDB file.

It ensures, for the tenant and the tables that were collected:

- **Each table can be fetched with this key.**
- **The values fit the declared types,** and no column declared not null holds a null. dlt refuses such a row.
- **No key repeats** in a table.
- **The values of each reference find their row.** This is the only check that catches a reference that is right on paper and wrong in practice.
- **The cursors work.** The second collection fetches only changed rows, and each collection prints the requests it made.

It reports each reference as one of four:

- **Resolved:** every value found a row.
- **Values without a row:** some values point at nothing, with the count. When the referenced table was collected and is empty, that is all of them.
- **Not exercised:** no value was collected, so the reference is unproven.
- **Left out:** the selection does not store the rows it points at, or one of the two tables failed.

It does not ensure:

- **Anything about data the tenant does not hold.** Another tenant's data can differ.
- **Complete references in a partial run.** With `--since`, rows that older rows point at are missing. Test references without it.
- **That every field of a response is declared.** For REST, a field that the file does not declare is dropped without a report.
- **That deletions at the vendor are noticed.**

### A part against the whole

```sh
GITHUB_TOKEN=$(gh auth token) uv run sources.py compare
```

It needs real keys and is run locally, not in CI. `compare.yaml` names the tenant of each vendor and the variable that holds its key. A vendor whose variable is not set is skipped. Both vendors with a key take about two minutes.

- **The whole first.** Everything is collected once, the first ten rows of every list, and the vendor's answers are kept in memory.
- **Then every node of the tree alone,** from the kept answers. The vendor is not asked again, so the data cannot change in between.
- **`--rows`** sets how many rows of every list are collected.
- **It exits with 1** on an issue, and when no node of a vendor was compared. A table that the whole failed to collect is named and not compared.

```text
github: collecting the first 10 rows of every list
  the whole: 359 rows in 20 tables, 70 requests
  issues                                             10 rows,    1 requests: all in the whole
  issues/users                                       11 rows,    1 requests: all in the whole
  pull_requests/pull_request_reviews                 83 rows,   11 requests: all in the whole
```

It ensures, for every node:

- **Its rows are rows of the whole,** with the same values. Otherwise the columns that differ are named.
- **Nothing is only there when everything is selected.** The nodes that fill a table give, together, every row that the whole holds.
- **It sends no request that the whole did not send.**

It does not ensure:

- **That a node stores no rows of another node of the same table.** Such rows are rows of the whole too. The check on the definitions covers which lists are read and which tables are stored.
- **Anything about a second collection,** or about a node that is ticked later.
- **Anything about the rows after the first ones.**

### From recorded answers

```sh
uv run sources.py cases
uv run sources.py cases slack
```

It needs no key and calls no API. A case is one collection of a vendor: a file in `vendors/<name>/cases` that names the state the collection starts with, the time it runs at, and what it has to do. The collection reads the vendor's answers from `answers.json` beside the cases, as they were recorded from the vendor's API. A case of Slack, shortened:

```yaml
case: A thread is read when its latest reply is newer than the position of its channel, and no other thread is.
clock: 1797264162
select: [channels/messages]
state:
  fetched_messages:
    positions: { C0CRQ1HBF5G: "1797000000.000000" }
expect:
  requests:
    {
      /api/conversations.list: 1,
      /api/conversations.history: 4,
      /api/conversations.replies: 1,
    }
  rows: { messages: 60 }
```

- **A case is one thing a vendor's API does that the collection has to handle,** and its `case` says it as a sentence. Something a collection does not find is a case as well.
- **`state` is the state of dlt that the collection starts with,** by dlt resource. Without it the collection is a first one.
- **`clock` is the time the collection runs at.** A vendor's Python file that reads the time gets this one.
- **`expect` names the requests that are sent, by path, the rows that are written, by table, and the state that is left.** Or `fails`, with a part of the failure, and beside it the requests that are sent until then. A person writes it from what the vendor's answers hold, and the comments of the case say how. It is never taken from what the collection did.
- **A path of `requests` can hold a `*`,** which counts the requests of every path that fits: `/drive/v3/files/*/comments` is the comments of every file.
- **`holds` under `expect` names rows that a table has to hold,** each by some of its columns. Notion's cases name a block with its position and its depth. **`lacks` names rows that it must not hold,** which is how a case shows something that a collection does not find.
- **What `expect` leaves out is not checked.**
- **`again` is a second collection,** into the tables that the first one wrote and from the state that it left, with an `expect` of its own. It shows what dlt keeps between two collections and a case cannot write by hand, such as the rows at a cursor's last value. With a `state` of its own it starts from that state, which shows what a collection does to rows that are already held, such as deleting one.
- **`since` is where a first collection starts,** for a vendor whose first collection would otherwise read everything.
- **The state is compared without the hashes** that dlt keeps of the rows at a cursor's last value.
- **A request without a recorded answer fails the case.** So a change to which requests a collection sends shows.
- **Several cases read the same answers.** What differs between them is the state they start with.
- **A request that dlt sends again is sent at once,** and each time counts as a request. A recorded answer is the same after any wait.
- **The cases of the made-up vendor read answers that are written by hand.** They show what the shared code does with an answer that cannot be recorded when it is wanted, such as one that `throttled` names.

Recording asks the vendor, with a real key, and only reads:

```sh
SLACK_TOKEN=... uv run sources.py cases slack --record --secret-from SLACK_TOKEN
```

- **Only a request that has no recorded answer is sent.** Its answer is added to the file, with the day it was recorded. To read every answer again, after the vendor's API changed, delete the file first.
- **The answers are stored as the vendor gave them,** one answer a line and without the request's headers. Of an answer's headers only `Link` is kept, which says where the next part of a list is. Record from a tenant that was made for testing, and never from a customer's.
- **A situation that the tenant does not hold is made by hand in the vendor's own app,** and then recorded.
- **A tenant that was not made for testing needs a `shrink.py` beside the cases.** Its function `shrink` gets every answer before it is kept, and returns what is recorded. Notion's keeps six pages and two data sources of the workspace and replaces every text, so that the ids, the types, the times and the way a list is cut into answers are Notion's, and nothing else is. The collection that records reads the shrunk answers as well, so the answer as the vendor gave it is written nowhere.

It does not ensure:

- **That the vendor still answers as recorded.**
- **Anything about a situation that no case holds.**

## Reference

### The source file

A table of `vendors/linear/source.v1.yaml`, shortened:

```yaml
name: linear
x-version: 1
x-api: graphql
client:
  url: https://api.linear.app/graphql
  auth: { type: api_key, name: Authorization, location: header }
resources:
  - name: issues
    x-origin: Issue
    primary_key: id
    graphql: { field: issues, cursor: updatedAt }
    columns:
      id: { data_type: text, nullable: false, x-origin: Issue.id }
      assignee_id: { data_type: text, x-origin: Issue.assignee.id }
    x-references:
      - {
          label: assignee,
          columns: [assignee_id],
          referenced_table: users,
          referenced_columns: [id],
        }
```

- **`columns` and `primary_key`** are dlt's own schema vocabulary.
- **`client.auth`** is the `auth` setting of dlt's REST source, without the secret. A key that is sent in the address of a request is refused when collecting, because messages of failures and recorded answers hold the address.
- **`graphql`, or `endpoint` for REST,** says how the table is fetched. `endpoint` is the configuration of dlt's REST source.
- **Keys that start with `x-`** are this folder's additions. dlt copies them into its schema and does not read them.
  - `x-origin`: the type or field of the vendor's description that a table or column comes from.
    A path can go into an object, and into a list of names and values: `Message.payload.headers.Subject` is the value of the element with the name `Subject`.
  - `x-references`: the [references](#references) of a table. dlt's own `references` key keeps one per referenced table, and an issue refers to users twice.
  - `x-api`: the kind of API, which selects the fetcher.
  - `x-generated-from`: the SHA-256 digest of each file the version was generated from.
  - `x-external-id`: where the vendor's own ID of what is collected is read, such as the ID of a Slack workspace. It tells two connections of one vendor apart. No step reads it yet.
  - `x-parent-table`, `x-embedded`, `x-link`: how a REST table is filled when it has no list of its own.
  - `x-throttled`: the answers of a REST vendor after which a request is sent again, in `client`.

A folder keeps every version: `source.v1.yaml`, `source.v2.yaml` and so on. A version is never changed in what it collects, so an integration that still collects with an older version keeps a file that describes its tables. Only the digests of the files it was generated from, `x-external-id` and the order of its columns can be written again in place.

### What the shared code decides, and what a vendor file decides

The code in `kinds` and `common` is the same for every vendor. A vendor is its folder.

| Where                  | Holds                                                                   | Rule                                                     |
| ---------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------- |
| `kinds`, `common`      | The mechanics: the ways a table is filled, and how a name is spelled    | No vendor's name, and no value that fits one vendor only |
| `vendor.yaml`          | Every choice: names, keys, labels, formats, what to leave out or ignore | Only settings that the schema of the kind lists          |
| A vendor's Python file | What no setting can describe, such as Gmail's history                   | Used before the shared code gets something new           |

- **`kinds/rest/vendor.schema.yaml` and `kinds/graphql/vendor.schema.yaml` are the reference.** Each is a JSON Schema, written in YAML: every setting, what it says, the kind of its value and an example. A `vendor.yaml` that does not fit is refused, with the setting that is wrong. So a misspelled setting is not passed over, and a vendor that needs something new shows as such.
- **A `vendor.yaml` has the same blocks for every vendor:** `connection` for how the API is reached, `external_id` for the vendor's ID of what is collected, `description` for how its description is read, `changes` for how changed rows are found, and `tables`. Its comments say only what is special about the vendor.
- **A new mechanism enters the shared code when a second vendor needs it.** Until then it is the first vendor's Python.
- **A change to the shared code must leave every source file as it is.** The [check on the definitions](#on-the-definitions) compares the bytes for every vendor.
- **Collecting reads the source file and not the generator.** A change to the generate step alters source files that are written later. A change to a fetcher alters how every source file is read, and a live run or recorded answers test that.

Two rules about names stay in the shared code, the same for every vendor: a column is called after its field in snake case, and a column that refers to an object ends in `_id`. Where an object and a plain field ask for the same column, as `author` and `author_id` do, the plain field is the column. Any other two fields that ask for the same column are refused. For GraphQL, a list of children is a Relay connection and an entity is named by `id`: that is the kind of API, and not a vendor's choice.

### From a vendor file to a source file

GitHub's members of a team, as a person wrote the table in `vendors/github/vendor.yaml`:

```yaml
connection:
  absent:
    - { status_code: 404 }
description:
  identifier: id
tables:
  team_members:
    path: /orgs/{org}/teams/{team_slug}/members
    parent: { table: teams, team_slug: slug }
    from_parent: { team_id: id }
    key: [team_id, id]
```

The generate step writes this into `source.v1.yaml`, with 22 more columns:

```yaml
- name: team_members
  x-origin: team-member
  primary_key: [team_id, id]
  endpoint:
    path: /orgs/{org}/teams/{resources.teams.slug}/members
    response_actions:
      - { status_code: 404, action: ignore }
  x-parent-table: teams
  include_from_parent: [id]
  columns:
    team_id:
      { data_type: bigint, nullable: false, x-origin: team.id, x-parent: id }
    login: { data_type: text, nullable: false, x-origin: team-member.login }
    id: { data_type: bigint, nullable: false, x-origin: team-member.id }
  x-references:
    - {
        label: team,
        columns: [team_id],
        referenced_table: teams,
        referenced_columns: [id],
      }
```

| In the source file                          | Comes from                                                              |
| ------------------------------------------- | ----------------------------------------------------------------------- |
| `name`, `primary_key`                       | The table's name and its `key` in `vendor.yaml`                         |
| `endpoint.path`                             | `path`, with the placeholder that `parent` fills from the team's `slug` |
| `response_actions`                          | `connection.absent`: a team that is gone has no members                 |
| `x-parent-table`, `include_from_parent`     | `parent` and `from_parent`                                              |
| The column `team_id` and the reference      | `from_parent`: the team's `id`, copied into each row                    |
| Every other column, its type and `nullable` | GitHub's API description: the items of the list at `path`               |
| `x-origin`                                  | The type and field of the description that a column is read from        |

### The page of the tables

```sh
uv run sources.py tables
```

`tables.md` in a vendor's folder is the source file in a form for a person: a diagram of the tables with their keys and references, and each table with its columns, their types, whether they can be null, what they refer to and which field of the vendor's API they are read from. It is made from the source file alone.

- **It says what a collection writes.** A table has the declared columns and no others, because a row that does not fit fails the collection. A run against Google Drive wrote 124 columns, each with the declared name, type and nullability.
- **It does not say whether a column is filled.** That depends on the vendor and on the tenant's data.
- **It cannot fall behind.** The check on the definitions compares the page with what the tables step writes now.

### GraphQL and REST

The steps, the commands and the shape of the source file are the same. This differs:

|                          | GraphQL                                                           | REST                                                               |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| The vendor's description | The schema, by introspection                                      | An OpenAPI file, 3.0 or 3.1, or a Google Discovery document        |
| Which tables             | Every type with its own list and a filter for changes             | The lists that `vendor.yaml` names                                 |
| References               | All from the schema                                               | Declared in `vendor.yaml`, plus those that follow from the tables  |
| How a table is filled    | From its own list                                                 | From its own list, per row of a parent, or from other tables' rows |
| Fetching                 | A query built from the declared columns                           | dlt's REST source                                                  |
| Collecting               | Each table by itself, so one refused table does not stop the rest | All tables together                                                |

A REST table is filled in one of three ways, and the source file states which. This is the hierarchy of the data:

- **Its own list:** it has an `endpoint` and no parent.
- **Once per row of a parent:** the address holds the parent's id, and `x-parent-table` names the parent. GitHub's reviews are read per pull request.
- **From the rows of other tables:** `x-embedded` takes objects that sit inside other responses, such as the user inside an issue. A place without a `path` is the row itself: the members of a team are users, so that list fills `users` and keeps the user's id in its own table. `x-link` makes one row per element of an array, such as the labels of an issue.

### Layout

```text
sources.py      the one command: pin, inventory, generate, check, tables, types, run, compare, cases, test
tests/          the checks that need no key, as tests for CI, and the made-up vendor `example`
compare.yaml    the tenant that each vendor is compared with
common/         the same for every source
kinds/          one folder per kind of API, each with the same five parts
  graphql/      pin, inventory, generate, fetcher, and vendor.schema.yaml: what a vendor.yaml can hold
  rest/         pin, inventory, generate, fetcher, and vendor.schema.yaml: what a vendor.yaml can hold
vendors/        one folder per vendor: vendor.yaml and what is generated from it, tables.md to read, and its cases
```

`vendor.yaml` names the vendor's kind under `api`. `sources.py` hands `pin`, `inventory` and `generate` to that kind's file of the same name. `check`, `run`, `compare` and `cases` are the same code for every kind. A fetcher turns a source file and what a tenant brings into a dlt source, and from there dlt collects.

### Open

- This folder collects into a local DuckDB file to try a source. It does not yet write the Delta tables that the ledger captures from.
- A selection is given to the run step. Nothing stores a tenant's selection yet.
- A node that is ticked later only gets rows for what changes from then on, because the cursor belongs to the list above it.
- For Linear, only types with their own list and a filter for changes have a table.
- A row of a link table is not removed when the element leaves the array.
- A vendor's Python file has no version. Every version of the source file uses the same one.
- A vendor that publishes nothing to build a description from is not supported yet. It would need a small OpenAPI file written by hand.
- A description that is built from recorded answers has the types that those answers show. Nothing in it says whether a field can be null, so every column but the key can be.
- The inventory holds the `GET` lists. A list that is read with `POST` is not in it.
- A field that can hold a plain value and has no one type, such as text or a number, has no column. The generate step refuses it, and no setting leaves a single field out.
- A list inside a row cannot be a table of its own with the row's key, as the replies of a Drive comment or the permissions inside a Drive file.
- The label of a reference to a parent is the parent table's name without its last `s`, and a `vendor.yaml` cannot state another.
- Where a first collection of a GraphQL source starts is in its fetcher, and not a setting.
- Six vendors have cases: Slack's messages, Notion's pages and blocks, GitHub's issues, events and pull requests, five of Linear's tables, Gmail's messages and labels, and the people in made-up headers, and Google Drive's files with what hangs below them, and its change log. The other tables have no test that runs without a key.
- That a request is sent again after an answer that `throttled` names has two cases, on a list of the made-up vendor. No case holds such an answer of Gmail, and none sends the request from a vendor's Python file.
- A case ends at the first table that fails. That a table which the key cannot read does not stop the others, as for Linear, has no case.
- No case holds a synced block of Notion, neither one that is listed twice in a page nor one that copies another: the workspace that Notion's cases are recorded from has none.
