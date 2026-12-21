{% macro property_entry(prop) -%}
row(
    '{{ prop.property_type.rsplit('v/', 1)[0] }}',
    CASE WHEN {{ prop.value_sql }} IS NOT NULL THEN
        json_object(
            'value', {{ prop.value_sql }},
            'metadata', json_object(
                'dataTypeId', {{ prop.data_type_sql | indent(8) }}
            )
        )
    END
)
{%- endmacro %}

{% macro graph_properties(props) %}
    {% if not props %}
        {{ return('\'{"value":{}}\'::JSON') }}
    {% endif %}
    {% set entries = [] %}
    {% for prop in props %}
        {% do entries.append(hash_projection.property_entry(prop)) %}
    {% endfor -%}
json_object(
    'value', map_from_entries(list_filter([
        {{ entries | join(',\n') | indent(8) }}
    ], lambda entry: entry[2] IS NOT NULL))
)
{%- endmacro %}

{% macro project_rows(relation, rules, needs_units) -%}
    {% set props = rules | selectattr('role', 'equalto', 'property') | list -%}
    SELECT
    {%- if rules[0].kind == 'entity' %}
    {{ rules[0].value_sql }} AS source_id,
    '{{ rules[0].entity_type }}' AS entity_type,
    {%- else %}
        {%- for side in rules[:2] %}
    '{{ side.endpoint_type }}' AS {{ side.role }}_type,
    {{ side.value_sql }} AS {{ side.role }}_id,
        {%- endfor %}
    '{{ rules[0].entity_type }}' AS link_type,
    {%- endif %}
    {{ hash_projection.graph_properties(props) | trim | indent(4) }} AS properties
FROM {{ relation }} AS r
    {%- if needs_units %}
CROSS JOIN units AS u
    {%- endif %}
{%- endmacro %}
