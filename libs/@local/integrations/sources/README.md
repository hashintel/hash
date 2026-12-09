# HASH Integration Sources

The translation layer between arbitrary APIs and stable, predictable tables. [dlt](https://dlthub.com) does the fetching. This folder adds a declared schema that is generated from the vendor's own API description, checked for changes, and safe to join.

The work ends at the tables. It transforms nothing and maps nothing to entities.

Vendors today: [Linear](vendors/linear/README.md) over GraphQL, and [GitHub](vendors/github/README.md) and [Gmail](vendors/gmail/README.md) over REST. Each vendor's README lists its tables, what was written by hand and what is generated.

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
- **`vendor.yaml`:** the one file a person writes. It holds what the description does not state, such as the API address, how the key is sent, the field that holds the last change, and tables to leave out.
- **The source file:** generated from both. It is versioned and never edited by hand.
- **Fetching, paging, cursors and loading:** dlt.

How much is written by hand depends on the API. A GraphQL schema states the tables and how they relate, so Linear's `vendor.yaml` holds only basic settings. An OpenAPI file states neither, so GitHub's also names the tables and some references.

Left alone, dlt writes every field a response holds and gives a nested object a table with keys that dlt invents. The fetchers of this folder hand dlt rows of the declared columns only, with the vendor's ids as keys. That is what makes the declared references hold.

## Adding a source

Every step is a command of `sources.py` and is the same for every vendor. `uv run` installs what it needs. Run it from this folder, or give the path to `sources.py` from elsewhere.

| Step         | Done by  | Command                                          | Result                                                           |
| ------------ | -------- | ------------------------------------------------ | ---------------------------------------------------------------- |
| 1. Settings  | a person |                                                  | `vendors/<name>/vendor.yaml`                                     |
| 2. Pin       | script   | `uv run sources.py pin <name>`                   | The vendor's API description, in the vendor's folder             |
| 3. Inventory | script   | `uv run sources.py inventory <name>`             | `inventory.json`: everything the API offers                      |
| 4. Choose    | a person |                                                  | `vendor.yaml`: what to collect and what to leave out             |
| 5. Generate  | script   | `uv run sources.py generate <name>`              | `source.v1.yaml`                                                 |
| 6. Check     | script   | `uv run sources.py check <name>`                 | A report of what differs from the vendor's description           |
| 7. Run       | script   | `uv run sources.py run <name> --secret-from VAR` | Two collections into a local DuckDB file, and checks of the data |

- **`vendor.yaml` is the only file a person writes.** A vendor whose changes no setting can describe also has one Python file, as Gmail does.
- **Everything else in the folder is generated** and never edited by hand.
- **Steps 2 to 6 need no key.** Step 7 calls the vendor's API with a real key and runs locally.
- **Collecting reads the source file and not `vendor.yaml`.** A tenant brings the rest: a secret, the values that fill placeholders such as `{owner}`, and where to start.
- **In step 4** a person names the tables to leave out under `skip`. For a REST source a person also names the tables and declares the references.

## References

A reference says that a column of one table holds the key of a row of another table: `issues.assignee_id` holds a `users.id`. Later joins are built from references.

- **GraphQL:** every reference is generated from the schema.
- **REST:** some follow from how the tables are filled, and the rest are declared in `vendor.yaml`. A declared reference can use any column: a GitHub comment names its issue by the issue's address, so the reference is from `issue_comments.issue_url` to `issues.url`.

## Tests

There are three checks.

### On the definitions

```sh
uv run sources.py check linear
uv run sources.py check
```

Without a name it checks every vendor. It needs no key and calls no API. It generates the source file again in memory and compares the result with the file. It exits with 1 on a breaking difference or a broken reference.

It ensures:

- **Every column exists at the vendor,** with the declared type and nullability, and is not deprecated.
- **Every reference lines up.** The referenced table exists, the column on each side exists, and both columns have the same type.
- **The file is current.** Generating again would write the same file.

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
- **Values without a row:** some values point at nothing, with the count.
- **Not exercised:** no value was collected, so the reference is unproven.
- **Left out:** one of the two tables was not collected in this run.

It does not ensure:

- **Anything about data the tenant does not hold.** Another tenant's data can differ.
- **Complete references in a partial run.** With `--since` or `--tables`, rows that older rows point at are missing. Test references without `--since`.
- **That every field of a response is declared.** For REST, a field that the file does not declare is dropped without a report.
- **That deletions at the vendor are noticed.**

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
      - { label: assignee, columns: [assignee_id], referenced_table: users, referenced_columns: [id] }
```

- **`columns` and `primary_key`** are dlt's own schema vocabulary.
- **`client.auth`** is the `auth` setting of dlt's REST source, without the secret.
- **`graphql`, or `endpoint` for REST,** says how the table is fetched. `endpoint` is the configuration of dlt's REST source.
- **Keys that start with `x-`** are this folder's additions. dlt copies them into its schema and does not read them.
  - `x-origin`: the type or field of the vendor's description that a table or column comes from.
  - `x-references`: the [references](#references) of a table. dlt's own `references` key keeps one per referenced table, and an issue refers to users twice.
  - `x-api`: the kind of API, which selects the fetcher.
  - `x-generated-from`: the SHA-256 digest of each file the version was generated from.
  - `x-parent-table`, `x-embedded`, `x-link`: how a REST table is filled when it has no list of its own.

A folder keeps every version: `source.v1.yaml`, `source.v2.yaml` and so on. A version is never changed after it is written, so an integration that still collects with an older version keeps a file that describes its tables.

### GraphQL and REST

The steps, the commands and the shape of the source file are the same. This differs:

|                          | GraphQL                                                           | REST                                                               |
| ------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------ |
| The vendor's description | The schema, by introspection                                      | An OpenAPI file or a Google Discovery document                     |
| Which tables             | Every type with its own list and a filter for changes             | The lists that `vendor.yaml` names                                 |
| References               | All from the schema                                               | Declared in `vendor.yaml`, plus those that follow from the tables  |
| How a table is filled    | From its own list                                                 | From its own list, per row of a parent, or from other tables' rows |
| Fetching                 | A query built from the declared columns                           | dlt's REST source                                                  |
| Collecting               | Each table by itself, so one refused table does not stop the rest | All tables together                                                |

A REST table is filled in one of three ways, and the source file states which. This is the hierarchy of the data:

- **Its own list:** it has an `endpoint` and no parent.
- **Once per row of a parent:** the address holds the parent's id, and `x-parent-table` names the parent. GitHub's reviews are read per pull request.
- **From the rows of other tables:** `x-embedded` takes objects that sit inside other responses, such as the user inside an issue. `x-link` makes one row per element of an array, such as the labels of an issue.

### Layout

```text
sources.py      the one command: pin, inventory, generate, check, run
common/         the same for every source
kinds/          one folder per kind of API, each with the same four parts
  graphql/      pin, inventory, generate, fetcher
  rest/         pin, inventory, generate, fetcher
vendors/        one folder per vendor: vendor.yaml and what is generated from it
```

`vendor.yaml` names the vendor's kind under `api`. `sources.py` hands `pin`, `inventory` and `generate` to that kind's file of the same name. `check` and `run` are the same code for every kind. A fetcher turns a source file and what a tenant brings into a dlt source, and from there dlt collects.

### Open

- This folder collects into a local DuckDB file to try a source. It does not yet write the Delta tables that the ledger captures from.
- A tenant cannot yet choose which tables to collect, beyond `--tables` of the run step.
- The folder is not a member of the repository's uv workspace, and its code is not covered by the lint tasks.
- For Linear, only types with their own list and a filter for changes have a table.
- A row of a link table is not removed when the element leaves the array.
- A vendor's Python file has no version. Every version of the source file uses the same one.
- A vendor with no API description at all is not supported yet. It would need a small OpenAPI file written by hand.
