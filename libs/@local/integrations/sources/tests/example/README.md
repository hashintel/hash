# Example

A made-up vendor: the API of a library, written by hand in [`api.yaml`](api.yaml). It has no tenant, and only its cases collect from it. It exists to show what the shared code does, on a description that is small enough to read.

`api.yaml` has one case of each shape that the generate step turns into a table, a column or a reference. [tables.md](tables.md) shows the result.

- **A change to the shared code that alters a result shows here.** The check on the definitions compares this folder's source file byte for byte, as for every vendor.
- **A new mechanism in the shared code gets a case here,** in `api.yaml` and `vendor.yaml`.
- **What the generate step refuses is listed in [`refusals.yaml`](refusals.yaml).** Each case is a small change to this folder's settings or description, with the message the step has to end with. A new refusal in the shared code gets a case there.
- **What the check has to find in a `types` block is listed in [`faults.yaml`](faults.yaml).** `vendor.yaml` maps four tables to entity types, with one of every way a column and a reference can be mapped. Each case is a small change to that block, with the issue the check has to give. A new check of the block gets a case there.
- **What a collection does with an answer that cannot be recorded when it is wanted has a case here,** in [`cases`](cases). The answers are written by hand in `cases/answers.json`, because there is no API to record them from. The two cases show `throttled`: a request that is sent again, and one with the same status code that is not.
- **Every step runs without a network.** `describe.py` returns `api.yaml`, so `pin`, `inventory`, `generate`, `tables` and `check --live` read no address.

## What each table shows

| Table              | Shows                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `books`            | A list, sorted by change time. Every kind of column: plain, nullable, json, an object with an id, left out                                          |
| `authors`          | Objects inside other rows, whose type the description names                                                                                         |
| `genres`           | A list that is read whole on every collection                                                                                                       |
| `book_genres`      | An array on a row, of other rows                                                                                                                    |
| `book_translators` | An array on a row, of the ids of other rows, with labels of its own                                                                                 |
| `chapters`         | A list per row of a parent, with a column from the parent and a key of two columns                                                                  |
| `reviews`          | A list that takes its parent as a query parameter, and that the API refuses for some rows. An object and a plain field that ask for the same column |
| `branches`         | A list inside an object, a text key, a cursor of its own, columns from deeper inside a row, a column that is skipped                                |
| `shelves`          | Rows that a Python function yields per row of a parent, with a value that it adds                                                                   |
| `book_keywords`    | Rows that a Python function yields and that the description has no type for, with a key made of them                                                |
| `branch_authors`   | A list of full records that are rows of another table                                                                                               |
| `loans`            | An item made of two parts, a parameter for changed rows, deleted rows, declared references                                                          |
| `members`          | Objects inside other rows, whose type the description does not name there                                                                           |
| `fines`            | One object per row of a parent, and a parent that a Python function yields                                                                          |
| `reservations`     | A list that is read with `POST`, whose item is one part with properties of its own                                                                  |
| `media`            | A `POST` list with a body and paging of its own, whose rows are a choice of two types                                                               |
| `publishers`       | A table that is skipped, and the references from and to it that are left out                                                                        |

## Not shown here

- **A Google Discovery document.** A vendor has one description, and this one is an OpenAPI file.
- **A GraphQL API.** Linear is the only vendor of that kind.
