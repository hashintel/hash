{% macro integration_instance() %}
    {% set instance = var('hash_instance', project_name) %}
    {% if instance is not string or not instance | trim or '::' in instance %}
        {{ exceptions.raise_compiler_error('Expected a nonempty hash_instance without ::') }}
    {% endif %}
    {{ return(instance) }}
{% endmacro %}

{# RFC 9562 UUIDv5, using the original sender's namespace and UTF-8 name.
   Set the version nibble to 5 and the variant's high two bits to 10. #}
{% macro graph_uuid(entity_type, source_id) -%}
    {% set instance = hash_projection.integration_instance() | replace("'", "''") -%}
    {% set digest -%}
        sha1(unhex('d6e2c7a1f84b4e3a9c0d5b7f1e3a2d4c') || encode('{{ instance }}::' || {{ entity_type }} || '::' || {{ source_id }}))
    {%- endset -%}
    (
        {{ digest }}[1:12] || '5' || {{ digest }}[14:16]
        || '89ab'[1 + (('0x' || {{ digest }}[17])::INTEGER & 3)] || {{ digest }}[18:32]
    )::UUID
{%- endmacro %}

{% macro link_uuid() -%}
    {% set endpoints = "left_type || '::' || left_id || '::' || right_type || '::' || right_id" -%}
    {{ hash_projection.graph_uuid('link_type', endpoints) }}
{%- endmacro %}

{# Real Graph LinkData with an unbound web. Only the sender knows its destination. #}
{% macro link_data(left_uuid, right_uuid) -%}
    json_object(
        'leftEntityId', '00000000-0000-0000-0000-000000000000~' || {{ left_uuid }},
        'rightEntityId', '00000000-0000-0000-0000-000000000000~' || {{ right_uuid }}
    )
{%- endmacro %}

{% macro identify_rows(kind, sql) -%}
SELECT
    projected.*,
    {% if kind == 'entity' -%}
        {{ hash_projection.graph_uuid('entity_type', 'source_id') }} AS entity_uuid
    {%- else -%}
        {{ hash_projection.link_uuid() }} AS entity_uuid,
        {{ hash_projection.link_data(hash_projection.graph_uuid('left_type', 'left_id'),
                                     hash_projection.graph_uuid('right_type', 'right_id')) }} AS link_data
    {%- endif %}
FROM (
    {{ sql | indent(4) }}
) AS projected
{%- endmacro %}
