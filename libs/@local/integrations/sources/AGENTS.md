# Integration sources

HASH root guidance applies. What this folder does, its steps and its tests are in [`README.md`](README.md). Run every command from this folder: `uv run sources.py <step>`.

## Adding or changing a vendor

A vendor is its folder in `vendors/`. A person or an agent writes `vendor.yaml`, and for what no setting can describe one Python file. Every other file there is generated: never edit it by hand.

- Choose how each table is filled from the overview in the README, [Choosing how a table is filled](README.md#choosing-how-a-table-is-filled). It starts from the shape the data arrives in.
- Take the exact form of a setting from `kinds/rest/vendor.schema.yaml` or `kinds/graphql/vendor.schema.yaml`. A `vendor.yaml` that does not fit its schema is refused.
- Follow the steps of [Adding a source](README.md#adding-a-source): `pin`, `inventory`, `generate`, `check`, `tables`.
- `uv run sources.py check` has to pass for every vendor before the work starts and when it ends. It needs no key.

## Changing the shared code

`kinds/` and `common/` are the same for every vendor. A change there alters how every vendor is generated or collected.

- The shared code holds no vendor's name and no value that fits one vendor only. Such a choice is a setting of `vendor.yaml`, listed in the schema.
- Something new enters the shared code when a second vendor needs it. Until then it is the first vendor's Python file.
- Before changing the shared code, say which assumption a vendor breaks and why a setting cannot solve it.
- After the change, `check` has to say "the same bytes when generated again" for every vendor that the change was not meant for.
- A change to a fetcher is not covered by `check`. Run `compare` on a vendor that uses the changed path.

## What needs a person

- A key or token. Never print one, and never write one to a file in the repository.
- What to collect from a vendor, and any change to what a table holds.
- `run` and `compare` call a vendor's API with a real key. Print counts, not the collected data.
