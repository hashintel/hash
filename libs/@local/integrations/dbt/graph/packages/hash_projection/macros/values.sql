{# The same rules are exported for the UI. Never interpolate user-supplied SQL. #}
{% macro graph_value(rule) %}
    {% set raw = 'r.' ~ adapter.quote(rule.inputs[0]) %}
    {% set value = 'nullif(trim(' ~ raw ~ '::varchar), \'\')' %}
    {% if rule.transformation == 'date' %}
        cast({{ value }} as date)
    {% elif rule.transformation in ['number', 'measure'] %}
        cast({{ value }} as decimal(30, 8))
    {% elif rule.transformation == 'boolean' %}
        cast({{ value }} as boolean)
    {% elif rule.transformation == 'integer' %}
        case when {{ value }} is null then null
            when regexp_full_match({{ value }}, '[+-]?[0-9]+([.]0+)?') then cast({{ value }} as hugeint)
            else error('Expected an integer') end
    {% elif rule.transformation in ['object', 'array', 'null'] %}
        case when {{ raw }} is null then null
            when json_type(cast({{ raw }} as json)) = '{{ rule.transformation | upper }}' then cast({{ raw }} as json)
            else error('Expected a JSON {{ rule.transformation }}') end
    {% elif rule.transformation == 'json' %}
        cast({{ raw }} as json)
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
