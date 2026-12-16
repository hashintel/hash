{# The same rules are exported for the UI. Never interpolate user-supplied SQL. #}
{% macro graph_value(rule) %}
{% set raw = 'r.' ~ adapter.quote(rule.inputs[0]) %}
{% set value = 'nullif(trim(' ~ raw ~ '::varchar), \'\')' %}
{% if rule.transformation == 'date' %}
        cast({{ value }} as date)
    {% elif rule.transformation in ['number', 'measure'] %}
        cast({{ value }} as decimal(30, 8))
    {% elif rule.transformation == 'year' %}
        cast({{ value }} as integer)
    {% elif rule.transformation == 'direct' %}
        {{ value }}
    {% else %}
{{ exceptions.raise_compiler_error('Unknown transformation: ' ~ rule.transformation) }}
{% endif %}
{% endmacro %}

{% macro graph_datatype(rule) %}
{% if rule.get('unit_map') %}
        coalesce(
            u.types['{{ rule.unit_map }}:' || trim(r.{{ adapter.quote(rule.inputs[1]) }})],
            u.types['{{ rule.unit_map }}:*'],
            error('Unmapped {{ rule.unit_map }} for {{ rule.model_id }}.{{ rule.inputs[0] }}')
        )
    {% else %}
        '{{ rule.data_type }}'
    {% endif %}
{% endmacro %}

{% macro graph_properties(props) %}
{% if props %}
        json_object('value', map_from_entries(list_filter([
            {% for p in props %}
                row('{{ p.property_type.rsplit('v/', 1)[0] }}',
                    case when {{ p.value_sql }} is not null then
                        json_object(
                            'value', {{ p.value_sql }},
                            'metadata', json_object(
                                'dataTypeId', {{ p.data_type_sql }}
{% if p.source_fields %}
                                    , 'provenance', json_object('sources', [
                                        {% for field in p.source_fields %}
                                            json_object('type', 'integration', 'location',
                                                json_object('name', 'sap-mock/{{ field }}'))
                                            {% if not loop.last %},{% endif %}
{% endfor %}
                                    ])
                                {% endif %}
                            )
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
{{ graph_properties(props) }} as properties
    from {{ relation }} as r
    {% if props | selectattr('unit_map', 'defined') | list %}
        cross join units as u
    {% endif %}
{% endmacro %}
