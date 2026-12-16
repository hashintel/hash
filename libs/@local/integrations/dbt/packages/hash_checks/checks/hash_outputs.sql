with outputs as ({{ hash_checks.outputs() }})
select unique_id, 'Expected hash.kind: entity or link' as violation
from outputs
where coalesce(kind, '') not in ('entity', 'link')
union all
select unique_id, 'Missing hash.entity_type'
from outputs
where coalesce(trim(json_extract_string(meta, '$.hash.entity_type')), '') = ''
union all
select null, 'Expected at least one enabled model in models/outputs/'
where not exists (select 1 from outputs)
