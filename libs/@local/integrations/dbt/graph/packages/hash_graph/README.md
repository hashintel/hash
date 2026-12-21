# hash_graph

A macros-only dbt package. It attaches typed mappings to `node.meta.hash` in `target/manifest.json`. It does not create relations, change schema naming, run checks, or connect to a graph. The generated projection expressions target DuckDB.

Install from a pinned HASH revision in `packages.yml`:

```yaml
packages:
  - git: https://github.com/hashintel/hash.git
    revision: <commit SHA>
    subdirectory: libs/@local/integrations/dbt/graph/packages/hash_graph
```

Run `dbt deps`, then `dbt parse` or `dbt build` as usual. Example entity model:

```sql
{{ config(meta=hash_graph.entity('https://example.org/types/entity-type/item/v/1', [
    hash_graph.identity(['order_id', 'position']),
    hash_graph.property('https://example.org/types/property-type/name/v/1', 'label',
                        data_type='https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1'),
])) }}

select order_id, position, label from {{ ref('stg_items') }}
```

Start an `entity` with `identity(column_or_list)`. Start a `link` with `left(entity_type, column_or_list)` and `right(entity_type, column_or_list)`. Endpoints must match the order and normalization of the corresponding entity key. Follow with any number of `property` rules. All type identifiers must be full versioned HTTPS URLs. A property defaults to the column named by its URL slug and requires one of `data_type`, `quantity` or `currency`. The latter two name unit columns, resolved during projection.

For example, `jq '.nodes["model.my_project.items"].meta.hash' target/manifest.json` shows the ordered input columns and projection rules without reading any records. Only the separate HASH runtime package materializes gold tables.
