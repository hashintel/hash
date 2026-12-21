{% macro graph_properties(props) %}
{% if props %}
        json_object('value', map_from_entries(list_filter([
            {% for p in props %}
                row('{{ p.property_type.rsplit('v/', 1)[0] }}',
                    case when {{ p.value_sql }} is not null then
                        json_object(
                            'value', {{ p.value_sql }},
                            'metadata', json_object('dataTypeId', {{ p.data_type_sql }})
                        )
                    end
                ){% if not loop.last %},{% endif %}
            {% endfor %}
        ], lambda entry: entry[2] is not null)))
    {% else %}
        '{"value":{}}'::json
    {% endif %}
{% endmacro %}

{% macro project_rows(relation, rules) %}
{% set props = rules | selectattr('role', 'equalto', 'property') | list %}
    select
        {% if rules[0].kind == 'entity' %}
            {{ rules[0].value_sql }} as source_id,
            '{{ rules[0].entity_type }}' as entity_type,
        {% else %}
{% for side in rules[:2] %}
                '{{ side.endpoint_type }}' as {{ side.role }}_type,
                {{ side.value_sql }} as {{ side.role }}_id,
            {% endfor %}
            '{{ rules[0].entity_type }}' as link_type,
        {% endif %}
{{ hash_projection.graph_properties(props) }} as properties
    from {{ relation }} as r
    {% if props | selectattr('unit_map', 'defined') | list %}
        cross join units as u
    {% endif %}
{% endmacro %}
