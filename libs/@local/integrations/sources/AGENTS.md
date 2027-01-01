# Integration sources

HASH root guidance applies. What this folder does, its steps and its tests are in [`README.md`](README.md). Run every command from this folder: `uv run sources.py <step>`.

`uv run sources.py test` runs every check that needs no key: the definitions and the cases. It has to pass before the work starts and when it ends, and CI runs it.

## Adding or changing a vendor

A vendor is its folder in `vendors/`. A person or an agent writes `vendor.yaml`, and for what no setting can describe one Python file. Every other file there is generated: never edit it by hand.

- Choose how each table is filled from the overview in the README, [Choosing how a table is filled](README.md#choosing-how-a-table-is-filled). It starts from the shape the data arrives in.
- Take the exact form of a setting from `kinds/rest/vendor.schema.yaml` or `kinds/graphql/vendor.schema.yaml`. A `vendor.yaml` that does not fit its schema is refused.
- Follow the steps of [Adding a source](README.md#adding-a-source): `pin`, `inventory`, `generate`, `check`, `tables`.
- A vendor's Python file sends every request with the `session` of the client settings it is given: `RESTClient(..., session=client["session"])`. Otherwise the answers that `throttled` names are not sent again.
- `uv run sources.py check` has to pass for every vendor before the work starts and when it ends. It needs no key.

## Changing the shared code

`kinds/` and `common/` are the same for every vendor. A change there alters how every vendor is generated or collected.

- The shared code holds no vendor's name and no value that fits one vendor only. Such a choice is a setting of `vendor.yaml`, listed in the schema.
- Something new enters the shared code when a second vendor needs it. Until then it is the first vendor's Python file.
- Before changing the shared code, say which assumption a vendor breaks and why a setting cannot solve it.
- After the change, `check` has to say "the same bytes when generated again" for every vendor that the change was not meant for.
- A new way to fill a table or a column gets a case in `tests/example`, the made-up vendor. A new refusal of the generate step gets a case in `tests/example/refusals.yaml`. A new check of a `types` block gets a case in `tests/example/faults.yaml`.
- A change to a fetcher is not covered by `check`. Run `compare` on a vendor that uses the changed path.

## Cases

`uv run sources.py cases` collects each case of `vendors/<name>/cases` from recorded answers. It needs no key, and it has to pass before the work starts and when it ends. The README has the form of a case, under [From recorded answers](README.md#from-recorded-answers).

- A change to a vendor's Python file or to a fetcher that makes a case differ is a change to what a collection does. Say which case differs and why, and change what the case expects only when a person agreed to the new behavior.
- Never make a case pass by taking what the collection did as what it expects. What a case expects follows from the vendor's answers, and its comments say how.
- A fault in what a collection reads, once it is found, gets a case.
- Never run `cases --record`. It asks the vendor's API with a real key and replaces what the cases are judged by. A person runs it, or asks for it by name.
- A case that needs a situation the tenant does not hold needs a person: say what to do in the vendor's app, and wait.

## What needs a person

- A key or token. Never print one, and never write one to a file in the repository.
- What to collect from a vendor, and any change to what a table holds.
- `run` and `compare` call a vendor's API with a real key. Print counts, not the collected data.
