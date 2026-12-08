# HASH Integration Sources

Describes each pull-based source of an integration in files, and collects it with [dlt](https://dlthub.com).

A source such as Linear is described by a source file: its tables, their columns, keys and relations, and how each table is fetched. dlt runs the fetch, rejects rows that differ from the declared schema, and keeps a cursor per table. This folder holds the source files, the code that turns a source file into a dlt source, and the steps that generate and check the files.

There are two kinds of API: GraphQL and REST. Linear is collected over GraphQL, and GitHub and Gmail over REST. The steps, the commands and the shape of a source file are the same for both.

The sections up to [REST sources](#rest-sources) use a GraphQL source as the example. That section lists what differs for a REST source.

## The flow

Every source is made in the same order:

| Step         | Done by  | Reads                                           | Writes                 |
| ------------ | -------- | ----------------------------------------------- | ---------------------- |
| 1. Settings  | a person | The vendor's documentation                      | `vendor.yaml`          |
| 2. Pin       | `pin`    | The vendor's live API description               | The pinned description |
| 3. Inventory | `inventory` | The pinned description                       | `inventory.json`       |
| 4. Choose    | a person | `inventory.json`                                | `vendor.yaml`          |
| 5. Generate  | `generate` | `vendor.yaml`, the pinned description, the inventory | `source.vN.yaml` |
| 6. Check     | `check`  | The source file, the pinned or the live description | A report            |
| 7. Run       | `run`    | The source file and what a tenant brings        | Tables                 |

`vendor.yaml` is the one file of a vendor that a person writes, and only steps 2 to 6 read it. In step 4 a person names what to leave out, and for a REST source the tables and the relations. Step 7 reads the source file and what a tenant brings: a secret, the values that fill the placeholders of the paths, and where to start.

Every step is a command of `sources.py` and takes the vendor's name:

```sh
uv run sources.py generate linear
```

The source file is the result. It can be checked in three ways: against the vendor's description, row by row by dlt during a collection, and against the collected tables. [What is checked](#what-is-checked) lists the checks.

How much a person decides depends on the vendor's API. Each vendor's README lists its steps and who does them: [Linear](vendors/linear/README.md), [GitHub](vendors/github/README.md) and [Gmail](vendors/gmail/README.md).

## Layout

```text
sources.py           the one command: pin, inventory, generate, check, run
common/              the same for every source
  vendor.py          a vendor's folder and its settings
  source_file.py     versions of a source file, what differs between two, what a tenant fills in
  connection.py      what a tenant brings: secret, path values, start
  checks.py          checks of collected data
  run.py             the run step
kinds/               one folder per kind of API, each with the same five parts
  graphql/
    pin.py  inventory.py  generate.py  check.py  fetcher.py
    schema.py        reads a GraphQL schema
  rest/
    pin.py  inventory.py  generate.py  check.py  fetcher.py
    description.py   reads an OpenAPI description or a Google Discovery document
vendors/             one folder per vendor
  linear/
    vendor.yaml  schema.graphql  inventory.json  source.v1.yaml
  github/
    vendor.yaml  description.json  inventory.json  source.v1.yaml
  gmail/
    vendor.yaml  description.json  inventory.json  source.v1.yaml  feed.py
```

`vendor.yaml` names the vendor's kind of API under `api`, and the source file under `x-api`. `sources.py` hands the first four steps to that kind's file of the same name. The `run` step is the same for every source: it asks the kind's `fetcher.py` for a dlt source and lets dlt collect.

A fetcher turns a source file and a connection into a dlt source. That is the one interface of this folder, and a new kind of API means writing the five parts.

## The files of a vendor

| File             | Holds                                                               | Written by       |
| ---------------- | ------------------------------------------------------------------- | ---------------- |
| `vendor.yaml`    | Settings the schema does not state, and what is left out            | a person         |
| `schema.graphql` | The vendor's schema, as its live endpoint returns it                | `pin`            |
| `inventory.json` | Every entity type of the schema and how it is reached               | `inventory`      |
| `source.v1.yaml` | The tables that are collected: columns, relations, fetch settings   | `generate`       |

Each file is made from the ones above it. Only the source file is read when data is collected.

The folder keeps every version of the source file: `source.v1.yaml`, `source.v2.yaml` and so on. A version is never changed after it is written, so an integration that still collects with an older version keeps a file that describes its tables.

## The source file

This is the `issues` table of `vendors/linear/source.v1.yaml`, shortened:

```yaml
name: linear
x-version: 1
x-api: graphql
x-generated-from:
  vendor.yaml: sha256:f90b1ee7...
  schema.graphql: sha256:25ad8d76...
  inventory.json: sha256:c85ba475...
client:
  url: https://api.linear.app/graphql
  auth:
    type: api_key
    name: Authorization
    location: header
  changed_since: 'filter: { {cursor}: { gte: "{value}" } }'
  page_size: 250
resources:
  - name: issues
    x-origin: Issue
    primary_key: id
    graphql:
      field: issues
      cursor: updatedAt
      page_size: 250
      arguments:
        includeArchived: true
    columns:
      id:
        data_type: text
        nullable: false
        x-origin: Issue.id
      assignee_id:
        data_type: text
        x-origin: Issue.assignee.id
      updated_at:
        data_type: timestamp
        nullable: false
        x-origin: Issue.updatedAt
    x-references:
      - label: assignee
        columns:
          - assignee_id
        referenced_table: users
        referenced_columns:
          - id
```

The file has three kinds of keys:

- `columns` and `primary_key` are dlt's own schema vocabulary. Every column is declared with its type and whether it can be null, so dlt does not infer the schema from the data.
- Keys that start with `x-` are annotations. dlt copies them into its schema and does not read them.
  - `x-origin` names the type or field of the vendor's schema that a table or column comes from. `Issue.assignee.id` is the `id` of the `assignee` of an `Issue`.
  - `x-references` lists the relations of a table: which column holds the key of which other table. dlt has a `references` field of its own, which keeps one relation per referenced table. An issue refers to users as assignee and as creator, so relations are an annotation.
- `graphql` says how the table is fetched: the list to page through, the field that holds the time of the last change, the page size and the arguments of the list. `client` holds what all tables share.
- `auth` in `client` is the `auth` setting of dlt's REST source, without the secret: it says how a tenant's key or token is sent. The fetcher is given the secret when data is collected. A GraphQL and a REST source file use the same setting.

`x-version` is the version of the file, the same number as in its name. `x-api` names the kind of API, and with it the fetcher that reads the file. `x-generated-from` holds the SHA-256 digest of each file the version was generated from, so a version can be traced to its input in git. The digests are not compared when two versions are compared: an edit of `vendor.yaml` that changes nothing in the source file writes no new version.

The fetcher builds one dlt resource per table. It builds the query from the columns' origins, so `Issue.assignee.id` becomes `assignee { id }`, follows the pages of the list, and reads each column's value at its origin.

## The inventory

`inventory.json` has one entry per entity type of the vendor's schema. An entity type is a type that implements the `Node` interface.

```json
{
  "Issue": {
    "access": "list",
    "via": "issues",
    "changes": "filter"
  }
}
```

- `access` says how the type is reached:
  - `list`: its own top-level list.
  - `scope`: its own list below a scope. A scope is a top-level field that takes arguments naming one object of the tenant, such as GitHub's `repository`. `vendor.yaml` lists the scopes.
  - `shared`: a list it shares with other types.
  - `single`: one top-level object.
  - `parent`: a field of another entity type.
  - `id`: only the top-level field that returns any entity for its id.
  - `none`: the script found no way.
- `via` names the field to read it from. Where a type can be reached in several ways, the script keeps one of the best, which is not always the one to collect from: GitHub's `Repository` is listed with `repository.forks`.
- `changes` says whether the list can be asked for changed rows only: `filter` when it takes a filter on the time of the last change, `sort` when it can be sorted by that time, and `none` otherwise.

The inventory is generated and holds nothing a person wrote. An entity type is collected when the newest source file has a table for it, skipped when `vendor.yaml` names its table under `skip`, and available otherwise. A type the vendor adds appears as available the next time the inventory is written.

## Adding or updating a vendor

Run `sources.py` from this folder. It declares its dependencies in its header, so `uv run` needs no project.

1. Write `vendor.yaml` in a new folder of `vendors`, named after the vendor.
2. Download the schema:

   ```sh
   uv run sources.py pin linear
   ```

3. Write the inventory:

   ```sh
   uv run sources.py inventory linear
   ```

4. Under `skip` in `vendor.yaml`, name each table that is not to be collected. A comment can say why.
5. Generate the source file:

   ```sh
   uv run sources.py generate linear
   ```

6. Check the source file against the schema. This step calls no API:

   ```sh
   uv run sources.py check linear
   ```

7. Collect from the live API into a local DuckDB file and check the data. `--secret-from` names the environment variable that holds the key:

   ```sh
   LINEAR_API_KEY=... uv run sources.py run linear --secret-from LINEAR_API_KEY
   ```

   `--tables` limits the collection to some tables, `--since` sets where the first collection starts, and `--data-dir` keeps the collected data.

## How a table is generated

The `generate` step writes a table for every entity type with `access` `list` and `changes` `filter` whose table `vendor.yaml` does not name under `skip`. For each field of the type:

- A reference to another entity type becomes an id column. When the referenced type has a table, the reference also becomes a relation.
- A plain field becomes a column. A scalar gets the dlt type that `vendor.yaml` gives it, an enum is text, and a list is JSON.
- A list of children is left out, because the table of the child type holds the reference back to its parent.
- A deprecated field, a field that needs an argument and an object without an id are left out.
- A plain field such as `issueId` beside a reference `issue` is left out, because both give the same column.

The step prints how many fields it left out for each reason.

## When the vendor's schema changes

To see whether the vendor has changed anything that the source file depends on, check the file against the vendor's live schema:

```sh
uv run sources.py check linear --live
```

The step downloads the schema, says whether the schema in the folder is older, and reports every column that the live schema no longer supports. It changes no file.

To take a change over, run the steps again, starting with `pin`. Each step reports its part of the change:

- `check` reports every column of the current source file that the new schema no longer supports: a field that is gone, deprecated, of another type, or of another nullability.
- `inventory` prints the entity types that are new and the ones that are gone since the last inventory.
- `generate` compares the file it generates with the newest version. When they differ, it writes the next version beside it and prints each difference as breaking or additive. When they are the same, it writes nothing.

A change is additive when rows collected under the previous file still fit the new one: a new table, a new column that can be null, a new relation, or another way to fetch. A removed table or column, a changed type, a changed nullability, a changed key and a removed relation are breaking.

For example, a schema in which `Issue.estimate` is gone, `Issue.title` can be null and `Issue.simulatedField` is new gives:

```text
wrote source.v2.yaml: 2 breaking and 1 additive changes
  breaking  issues.estimate removed
  breaking  issues.title can now be null
  additive  issues.simulated_field added
```

`check` and `run` use the newest version. `--version` selects another one. Checking an older version against the live schema shows whether the integrations that still collect with it are affected by a change:

```sh
uv run sources.py check linear --live --version 1
```

## What is checked

- `check` checks each column against the schema: the field exists, is not deprecated, and has the declared type and nullability. It checks that each relation names a table and a column of the file.
- dlt checks each row during a collection. A null in a column that is declared not null, or a value of another type, fails the collection.
- `run` checks the collected tables. No id may repeat in a table. For each relation it counts the ids that have no row in the referenced table. A second collection shows that the cursors leave only changed rows to fetch, and each collection prints the requests it made.

## REST sources

A REST source differs from a GraphQL source in nine ways.

**The description.** The vendor's API description is an OpenAPI file, or a Google Discovery document, which the code reads in the shape of an OpenAPI file. `pin` downloads it and writes two files. `description.whole.json` is the whole description, which the `inventory` step reads and git does not keep: GitHub's is several MB. `description.json` is the pinned part: the lists that `vendor.yaml` names as tables and every schema they refer to. After a table is added to `vendor.yaml`, `pin --cached` cuts the pinned part again from the whole description in the folder, so the description does not change on the way.

**The inventory.** An entry is a list, named by its path, and not an entity type:

```json
{
  "/repos/{owner}/{repo}/issues": {
    "item": "issue",
    "changes": "since"
  }
}
```

`item` names the schema of the list's items. `changes` is `since` when the list takes a parameter for the rows changed since a time, `sort` when it can be sorted by change time, and `none` otherwise. The path shows what a list needs: a placeholder is a value of the tenant, such as `owner`, or the id of a row of another list, such as `issue_number`. `selector` names the array of the rows where the API wraps a list in an object.

**The tables.** `vendor.yaml` names the lists to collect under `tables`, each with its path and parameters. An OpenAPI description does not say which lists matter, and one entity appears in several lists. A table that `skip` names stays defined and is not generated. A table that is filled from a skipped table has to be skipped with it, and a relation to a skipped table is left out.

**The relations.** An OpenAPI description does not state relations. `vendor.yaml` declares them under `relations`, and `generate` copies them into the source file. A relation can use any column: a GitHub comment names its issue by the issue's address, so the relation is from `issue_comments.issue_url` to `issues.url`.

**The fetch.** A table's `endpoint` is the configuration of dlt's `rest_api` source. dlt pages the lists, keeps the cursors, and reads a list with a parent once per collected row of the parent. Such a table names its parent under `x-parent-table`. The fetcher gives dlt the tenant's values as parameters, from which dlt fills the placeholders of the paths, and turns each item of a response into rows of the declared columns.

**Lists that return ids.** Gmail's list of messages returns ids. A list marked `fetch_only` in `vendor.yaml` is read and is not a table, and the path of one message is a table with that list as its parent.

**A list from a Python function.** Where no setting describes how to find the rows that changed, a table names a function of a Python file in the vendor's folder. Gmail's `feed.py` reads the mailbox's history and yields the ids of the messages to read again and to delete. dlt reads each message by its id as for any other parent. `deletes` on a table names the list whose items say which rows to delete, and gives the table a `deleted` column that marks such a row.

**Tables without a list of their own.** One response can fill several tables. A table with `x-embedded` is filled from objects inside the rows of other tables: GitHub's `users` holds every user object that an issue, a comment or a review carries. A table with `x-link` gets one row for every element of an array: `issue_labels` has one row per label of an issue, with the ids of both. Their rows have the vendor's ids as keys.

So the source file states for every table how it is filled: from its own list, from a list that is read per row of `x-parent-table`, or from the rows of other tables (`x-embedded`, `x-link`).

```yaml
  - name: issues
    x-origin: issue
    primary_key: id
    endpoint:
      path: /repos/{owner}/{repo}/issues
      params:
        state: all
        sort: updated
        direction: asc
        since:
          type: incremental
          cursor_path: updated_at
          initial_value: "1970-01-01T00:00:00Z"
    columns:
      user_id:
        data_type: bigint
        x-origin: issue.user.id
```

The steps:

```sh
uv run sources.py pin github
uv run sources.py inventory github
uv run sources.py generate github
uv run sources.py check github
GITHUB_TOKEN=... uv run sources.py run github --secret-from GITHUB_TOKEN --set owner=hashintel --set repo=hash --set org=hashintel --since 2026-11-23T00:00:00Z
```

`run` reads the names to give with `--set` from the placeholders of the source file's paths.

**How tables are collected together.** All tables of a REST source are collected in one dlt pipeline, because one response fills several tables and a child is read from its parent's rows. Each table of a GraphQL source has its own list and its own pipeline, so a table that the key cannot read is reported and the others still load.

## Scope

This folder collects into a local DuckDB file to try a source. It does not yet write the Delta tables that the ledger captures from.

Open:

- The folder is not a member of the repository's uv workspace, and its code is not covered by the lint tasks.
- A vendor's Python file, such as Gmail's `feed.py`, is code like the fetchers: it has no version, and every version of the source file uses it.
- Entity types without their own top-level list that can be filtered by change time have no table. The GraphQL `generate` step and fetcher do not handle a list below a scope, a list that can only be sorted by change time, or a type reached through a parent.
- A relation that the schema does not state, such as Linear's `labelIds`, has no place to be declared by hand.
- A table without rows is not created at the destination, so its relations are not counted.
- For a REST source, nothing compares the responses with the source file: a property that the API returns and the file does not declare is dropped without a report.
- A row of a link table is not removed when the element leaves the array.
- Three Linear tables depend on the key and the workspace: `audit_entries` and `usage_alerts` need permissions, and `jira_projects` needs a feature to be enabled.
