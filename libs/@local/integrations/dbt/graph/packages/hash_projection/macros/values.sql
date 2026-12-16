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
