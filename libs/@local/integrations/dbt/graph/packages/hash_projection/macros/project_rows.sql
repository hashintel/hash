{# Both endpoint rules carry the link's entity_type. Only endpoint_type varies by side. #}
{% macro project_rows(relation, mapping, types) -%}
    SELECT
    {%- if mapping.identity is defined %}
    {{ mapping.identity.value_sql }} AS source_id,
    '{{ mapping.identity.entity_type }}' AS entity_type,
    {%- else %}
    '{{ mapping.left.endpoint_type }}' AS left_type,
    {{ mapping.left.value_sql }} AS left_id,
    '{{ mapping.right.endpoint_type }}' AS right_type,
    {{ mapping.right.value_sql }} AS right_id,
    '{{ mapping.left.entity_type }}' AS link_type,
    {%- endif %}
    {{ mapping.decision_at.value_sql if mapping.decision_at is defined else 'NULL::TIMESTAMPTZ' }} AS decision_at,
    {{ hash_projection.graph_properties(mapping, types) | indent(4) }} AS properties
FROM {{ relation }} AS r
    {%- if mapping.values() | selectattr('unit_map', 'defined') | list %}
CROSS JOIN units AS u
    {%- endif %}
{%- endmacro %}

{# A missing SQL value omits the entry. An explicit JSON null still has metadata. #}
{% macro graph_properties(mapping, types) -%}
json_object(
    'value', map_from_entries(list_filter([
    {%- for base, rule in mapping.items() if rule.role == 'property' %}
        {% set prop = hash_projection.render_property(rule, types) -%}
        row(
            '{{ base }}',
            CASE WHEN {{ prop.value_sql }} IS NOT NULL THEN json_object(
                'value', {{ prop.value_sql }},
                'metadata', json_object('dataTypeId', {{ prop.data_type_sql | indent(16) }})
            ) END
        ){{ ',' if not loop.last }}
    {%- endfor %}
    ], lambda entry: entry[2] IS NOT NULL))
)
{%- endmacro %}
