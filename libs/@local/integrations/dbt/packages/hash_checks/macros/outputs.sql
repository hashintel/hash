{% macro outputs() %}
    select
        unique_id,
        name,
        meta,
        json_extract_string(meta, '$.hash.kind') as kind,
        json_extract_string(meta, '$.hash.key') as identity_column
    from {{ info_schema('models') }}
    where enabled
      and package_name = (select project_name from {{ info_schema('project') }})
      and starts_with(original_file_path, 'models/outputs/')
{% endmacro %}
