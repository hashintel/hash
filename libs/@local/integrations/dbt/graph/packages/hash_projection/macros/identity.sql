{# Entity and endpoint keys share one ordered, null-rejecting encoding. #}
{% macro key_rule(model, role, inputs, endpoint=none) %}
    {% if inputs is not sequence or inputs is string or inputs is mapping or not inputs %}
        {{ exceptions.raise_compiler_error(model.model_id ~ ': expected an ordered list for ' ~ role) }}
    {% endif %}
    {% if role != 'identity' %}
        {% do hash_projection.require_versioned_id('entity', endpoint, model.model_id) %}
    {% endif %}
    {% set parts = [] %}
    {% for name in inputs %}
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
    {{ return(dict(model, role=role, inputs=inputs, endpoint_type=endpoint,
                   transformation='composite' if inputs | length > 1 else 'direct',
                   value_sql="coalesce(" ~ key ~ ", error('NULL " ~ role ~ " key in " ~ model.model_id ~ "'))")) }}
{% endmacro %}
