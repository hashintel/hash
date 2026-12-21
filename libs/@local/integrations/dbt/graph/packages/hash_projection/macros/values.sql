{# The same rules are exported for the UI. Never interpolate user-supplied SQL. #}
{% macro static_conversion(data_type, owner) %}
    {% set conversions = {
        'https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1': 'direct',
        'https://blockprotocol.org/@blockprotocol/types/data-type/boolean/v/1': 'boolean',
        'https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1': 'number',
        'https://hash.ai/@h/types/data-type/movement-category/v/1': 'direct',
        'https://hash.ai/@h/types/data-type/stock-direction/v/1': 'direct',
        'https://hash.ai/@h/types/data-type/date/v/1': 'date',
        'https://hash.ai/@h/types/data-type/calendar-year/v/1': 'year',
        'https://hash.ai/@h/types/data-type/percentage/v/1': 'number'
    } %}
    {% if data_type not in conversions %}
        {{ exceptions.raise_compiler_error(owner ~ ': unsupported static data type: ' ~ data_type) }}
    {% endif %}
    {{ return(conversions[data_type]) }}
{% endmacro %}

{% macro graph_value(rule) %}
    {% set raw = 'r.' ~ adapter.quote(rule.inputs[0]) %}
    {% set value = 'nullif(trim(' ~ raw ~ '::varchar), \'\')' %}
    {% if rule.transformation == 'date' %}
        cast({{ value }} as date)
    {% elif rule.transformation in ['number', 'measure'] %}
        cast({{ value }} as decimal(30, 8))
    {% elif rule.transformation == 'boolean' %}
        cast({{ value }} as boolean)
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
