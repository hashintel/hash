with outputs as ({{ hash_checks.outputs() }}),
identities as (
    select unique_id, 'key' as role, identity_column as column_name, null as endpoint
    from outputs where kind = 'entity'
    {% for side in ['left', 'right'] %}
    union all
    select unique_id, '{{ side }}',
        json_extract_string(meta, '$.hash.{{ side }}.column'),
        json_extract_string(meta, '$.hash.{{ side }}.model')
    from outputs where kind = 'link'
    {% endfor %}
)
select identities.*, 'Identity must reference a declared column' as violation
from identities
where not exists (
    select 1 from {{ info_schema('node_columns') }} as cols
    where cols.node_unique_id = identities.unique_id
      and cols.column_name = identities.column_name
)
union all
select identities.*, 'Endpoint must reference an entity output'
from identities
where role <> 'key' and not exists (
    select 1 from outputs
    where kind = 'entity' and name = identities.endpoint
)
