# HASH Integration Sources

Describes each pull-based source of an integration in one file, and collects it with [dlt](https://dlthub.com).

A source such as Linear is described by a **source file**: its tables, their columns, keys and references, and how each table is fetched. The source file is generated. A person writes one file per vendor, `vendor.yaml`, and the steps below make everything else from it and from the vendor's own API description.

Vendors today: [Linear](vendors/linear/README.md) over GraphQL, and [GitHub](vendors/github/README.md) and [Gmail](vendors/gmail/README.md) over REST. Each vendor's README lists its tables and what its `vendor.yaml` holds.

## Adding a source

Every step is a command of `sources.py` and is the same for every vendor. Run it from this folder. `uv run` installs what it needs.

| Step         | Done by  | Command                                          | Result                                                           |
| ------------ | -------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| 1. Settings  | a person |                                                  | `vendors/<name>/vendor.yaml`                                     |
| 2. Pin       | script   | `uv run sources.py pin <name>`                   | The vendor's API description, in the vendor's folder             |
| 3. Inventory | script   | `uv run sources.py inventory <name>`             | `inventory.json`: everything the API offers                      |
| 4. Choose    | a person |                                                  | `vendor.yaml`: what to collect and what to leave out             |
| 5. Generate  | script   | `uv run sources.py generate <name>`              | `source.v1.yaml`                                                 |
| 6. Check     | script   | `uv run sources.py check <name>`                 | A report of what differs from the vendor's description           |
| 7. Run       | script   | `uv run sources.py run <name> --secret-from VAR` | Two collections into a local DuckDB file, and checks of the data |

Steps 2 to 6 need no key. Step 7 calls the vendor's API with a real key and runs locally.

Three rules hold for every vendor:

- **`vendor.yaml` is the only file a person writes.** It holds the API address, how the key is sent, how changes are found, and the choices of step 4. A vendor whose changes no setting can describe also has one Python file, as Gmail does.
- **Everything else in the folder is generated** and is never edited by hand.
- **Collecting reads the source file and not `vendor.yaml`.** A tenant brings the rest: a secret, the values that fill placeholders such as `{owner}`, and where to start.

In step 4 a person names the tables to leave out under `skip`. For a REST source a person also names the tables and declares the references, because an OpenAPI description states neither. The vendor's README says what was chosen.

## What dlt does and what this folder adds

| Part                                                            | Done by                                |
| --------------------------------------------------------------- | -------------------------------------- |
| Requests, paging, retries, sending the key                      | dlt                                    |
| Reading a list once per row of a parent, for REST               | dlt                                    |
| Cursors: where the last collection stopped                      | dlt                                    |
| Refusing a value of another type, or a null where none may be   | dlt                                    |
| Merging rows by key, deleting rows, writing to the destination  | dlt                                    |
| Fetching over REST                                              | dlt's REST source                      |
| Fetching over GraphQL                                           | this folder, from dlt's building parts |
| The source file: declared columns, references, versions          | this folder                            |
| Generating the source file from the vendor's description        | this folder                            |
| Checking the source file against the description                | this folder                            |
| Turning a response into rows of exactly the declared columns    | this folder                            |
| Checking collected data: repeated keys, references without a row | this folder                            |

Left alone, dlt writes every field a response holds, adds columns as new fields appear, and gives a nested object such as an issue's labels a table with keys that dlt invents. The fetchers of this folder give dlt rows of the declared columns only, with the vendor's ids as keys. That is what makes the declared references hold.

## The source file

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
      - { label: assignee, columns: [assignee_id], referenced_table: users, referenced_columns: [id] }
```

- **`columns` and `primary_key`** are dlt's own schema vocabulary. Every column is declared with its type and whether it can be null.
- **`client.auth`** is the `auth` setting of dlt's REST source, without the secret.
- **`graphql`, or `endpoint` for REST,** says how the table is fetched. `endpoint` is the configuration of dlt's REST source.
- **Keys that start with `x-`** are this folder's additions. dlt copies them into its schema and does not read them.
  - `x-origin`: the type or field of the vendor's description that a table or column comes from.
  - `x-references`: the [references](#references) of a table. dlt's own `references` key keeps one per referenced table, and an issue refers to users twice.
  - `x-api`: the kind of API, which selects the fetcher.
  - `x-generated-from`: the SHA-256 digest of each file the version was generated from.
  - `x-parent-table`, `x-embedded`, `x-link`: how a REST table is filled when it has no list of its own. See [GraphQL and REST](#graphql-and-rest).

A folder keeps every version: `source.v1.yaml`, `source.v2.yaml` and so on. A version is never changed after it is written, so an integration that still collects with an older version keeps a file that describes its tables. `generate` writes the next version only when the content differs, and prints each difference as breaking or additive.

## References

A reference says that a column of one table holds the key of a row of another table: `issues.assignee_id` holds a `users.id`. Links between entities are built from references, so they are checked on two levels.

**Without data, by `check`.** This calls no API:

- The referenced table exists in the file.
- The column on each side exists in its table.
- Both columns have the same type.

A reference that names a column that is not there, or two columns that cannot be joined, fails the check.

**On collected data, by `run`:**

- Every value of a referencing column finds a row of the referenced table.

The run step reports each reference as one of four:

| Report                  | Meaning                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| Resolved                | Every value found a row                                              |
| Values without a row    | Some values point at nothing, with the count                         |
| Not exercised           | No value was collected, so the reference is unproven, not confirmed  |
| Left out                | One of the two tables was not collected in this run                  |

A collection that starts at a date, or that leaves tables out, misses rows that older rows point at. To test references, run without `--since`.

Where a reference comes from depends on the kind of API. For GraphQL every reference is generated from the schema. For REST some follow from how the tables are filled, and the rest are declared in `vendor.yaml`. A declared reference can use any column: a GitHub comment names its issue by the issue's address, so the reference is from `issue_comments.issue_url` to `issues.url`.

## What is checked

- **`check`** generates the source file again in memory and compares it with the version. A breaking difference means the version relies on something the description no longer supports: a field that is gone or deprecated, another type, another nullability. An additive difference is something the next version would take over. With `--live` the file is generated from what the vendor publishes now, which shows what the vendor changed since the description was pinned. It also checks the [references](#references) without data. The check is the same code for every kind of API.
- **dlt** refuses a value of another type than declared, and a null in a column declared not null.
- **`run`** checks the collected tables: no key repeats, and the [references](#references) resolve. The second collection shows that the cursors leave only changed rows to fetch, and each collection prints the requests it made.

## When a vendor changes its API

```sh
uv run sources.py check linear --live
```

This changes no file. It lists what the vendor's live description no longer supports, and what is new:

```text
source.v1.yaml: 633 columns of 29 tables against what the vendor publishes now: 2 breaking and 1 additive differences, 0 issues
  breaking  issues.estimate removed
  breaking  issues.title can now be null
  additive  issues.simulated_field added
```

To take a change over, run the steps again from `pin`. `generate` then writes the next version and prints the same list.

A change is additive when rows collected with the previous version still fit: a new table, a new column that can be null, a new reference, another way to fetch. Everything else is breaking. `check` and `run` take `--version` for an older version.

## GraphQL and REST

The steps, the commands and the shape of the source file are the same. This differs:

|                          | GraphQL                                                           | REST                                                               |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| The vendor's description | The schema, by introspection                                      | An OpenAPI file or a Google Discovery document                     |
| Which tables             | Every type with its own list and a filter for changes             | The lists that `vendor.yaml` names                                 |
| References                | All from the schema                                               | Declared in `vendor.yaml`, plus those that follow from the tables  |
| How a table is filled    | From its own list                                                 | From its own list, per row of a parent, or from other tables' rows |
| Fetching                 | A query built from the declared columns                           | dlt's REST source                                                  |
| Collecting               | Each table by itself, so one refused table does not stop the rest | All tables together                                                |

A REST table is filled in one of three ways, and the source file states which:

- **Its own list:** it has an `endpoint` and no parent.
- **Once per row of a parent:** the address holds the parent's id, and `x-parent-table` names the parent. GitHub's reviews are read per pull request.
- **From the rows of other tables:** `x-embedded` takes objects that sit inside other responses, such as the user inside an issue. `x-link` makes one row per element of an array, such as the labels of an issue.

## Layout

```text
sources.py      the one command: pin, inventory, generate, check, run
common/         the same for every source
kinds/          one folder per kind of API, each with the same four parts
  graphql/      pin, inventory, generate, fetcher
  rest/         pin, inventory, generate, fetcher
vendors/        one folder per vendor: vendor.yaml and what is generated from it
```

`vendor.yaml` names the vendor's kind under `api`. `sources.py` hands `pin`, `inventory` and `generate` to that kind's file of the same name. `check` and `run` are the same code for every kind. A fetcher turns a source file and what a tenant brings into a dlt source, and from there dlt collects.

## Open

- This folder collects into a local DuckDB file to try a source. It does not yet write the Delta tables that the ledger captures from.
- A tenant cannot yet choose which tables to collect, beyond `--tables` of the run step.
- The folder is not a member of the repository's uv workspace, and its code is not covered by the lint tasks.
- For Linear, only types with their own list and a filter for changes have a table.
- A property that a REST API returns and the source file does not declare is dropped without a report.
- A row of a link table is not removed when the element leaves the array.
- A vendor's Python file has no version. Every version of the source file uses the same one.
