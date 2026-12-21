{# Entity and endpoint keys share one ordered, null-rejecting encoding. #}
{% macro key_rule(role, column, endpoint=none) %}
    {% set inputs = [column] if column is string else column %}
    {% if inputs is not sequence or inputs is mapping or not inputs %}
        {{ exceptions.raise_compiler_error(model.name ~ ': expected a column or ordered list for ' ~ role) }}
    {% endif %}
    {% set parts = [] %}
    {% set seen = [] %}
    {% for name in inputs %}
        {% if name is not string or not name | trim or name | lower in seen %}
            {{ exceptions.raise_compiler_error(model.name ~ ': invalid or duplicate key column: ' ~ name) }}
        {% endif %}
        {% do seen.append(name | lower) %}
        {% set part = 'r.' ~ adapter.quote(name) ~ '::varchar' %}
        {% if inputs | length > 1 %}
            {# Escape percent first so literal escape sequences cannot collide with colons. #}
            {% set part = "replace(replace(" ~ part ~ ", '%', '%25'), ':', '%3A')" %}
        {% endif %}
        {% do parts.append(part) %}
    {% endfor %}
    {% set separator = var('hash_identity_separator', '::') %}
    {% if separator not in [':', '::'] %}
        {{ exceptions.raise_compiler_error('hash_identity_separator must be : or ::') }}
    {% endif %}
    {% set key = parts | join(" || '" ~ separator ~ "' || ") %}
    {% set rule = dict(role=role, inputs=inputs, transformation='composite' if inputs | length > 1 else 'direct',
                       value_sql="coalesce(" ~ key ~ ", error('NULL " ~ role ~ " key in " ~ model.name ~ "'))") %}
    {% if role in ['left', 'right'] %}
        {% do hash_graph.require_versioned_id('entity', endpoint) %}
        {% do rule.update(dict(endpoint_type=endpoint)) %}
    {% endif %}
    {{ return(rule) }}
{% endmacro %}
