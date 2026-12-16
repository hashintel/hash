with outputs as ({{ hash_checks.outputs() }}),
expected as (
    select outputs.unique_id, cols.column_name
    from outputs
    join {{ info_schema('node_columns') }} as cols on cols.node_unique_id = outputs.unique_id
    where (kind = 'entity' and cols.column_name is distinct from identity_column)
       or (kind = 'link'
           and cols.column_name is distinct from json_extract_string(outputs.meta, '$.hash.left.column')
           and cols.column_name is distinct from json_extract_string(outputs.meta, '$.hash.right.column'))
),
mappings as (
    select unique_id, prop.key as column_name,
        json_extract_string(prop.value, '$.property_type') as property_type,
        json_extract_string(prop.value, '$.data_type') as data_type
    from outputs, json_each(outputs.meta, '$.hash.properties') as prop
)
select unique_id, column_name, 'Expected one mapping per declared property column' as violation
from expected full join mappings using (unique_id, column_name)
where expected.column_name is null or mappings.column_name is null
   or coalesce(trim(property_type), '') = '' or coalesce(trim(data_type), '') = ''
union all
select unique_id, property_type, 'Duplicate property mapping'
from mappings
group by unique_id, property_type
having count(*) > 1
