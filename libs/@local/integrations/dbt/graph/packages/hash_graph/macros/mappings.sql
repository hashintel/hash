{% macro require_versioned_id(kind, url) %}
    {% if url is not string or not modules.re.fullmatch("https://[^/?#'\\s]+(?:/[^/?#'\\s]+)*/types/" ~ kind ~ "-type/[^/?#'\\s]+/v/[1-9][0-9]*", url) %}
        {{ exceptions.raise_compiler_error(model.name ~ ': expected a full versioned ' ~ kind ~ ' type URL, got ' ~ url) }}
    {% endif %}
{% endmacro %}

{# dbt can silently discard unknown macro arguments unless we inspect them. #}
{% macro check_rule_args(extra, unknown) %}
    {% if extra or unknown %}
        {{ exceptions.raise_compiler_error(model.name ~ ': unexpected mapping arguments') }}
    {% endif %}
{% endmacro %}

{% macro identity(column) %}
    {% do hash_graph.check_rule_args(varargs, kwargs) %}
    {{ return(hash_graph.key_rule('identity', column)) }}
{% endmacro %}

{% macro left(entity, column) %}
    {% do hash_graph.check_rule_args(varargs, kwargs) %}
    {{ return(hash_graph.key_rule('left', column, entity)) }}
{% endmacro %}

{% macro right(entity, column) %}
    {% do hash_graph.check_rule_args(varargs, kwargs) %}
    {{ return(hash_graph.key_rule('right', column, entity)) }}
{% endmacro %}

{% macro property(name, column=none, data_type=none, currency=none, quantity=none) %}
    {% do hash_graph.check_rule_args(varargs, kwargs) %}
    {% do hash_graph.require_versioned_id('property', name) %}
    {% if column is none %}
        {% set column = name.split('/')[-3] %}
    {% endif %}
    {% if (currency and quantity) or (data_type and (currency or quantity)) %}
        {{ exceptions.raise_compiler_error(model.name ~ ': choose one data type, currency or quantity for ' ~ column) }}
    {% endif %}
    {% set rule = dict(role='property', inputs=[column], property_type=name, model_id=model.name) %}
    {% if currency or quantity %}
        {% do rule.inputs.append(currency or quantity) %}
        {% do rule.update({'unit_map': 'currency' if currency else 'quantity', 'transformation': 'measure'}) %}
    {% else %}
        {% do hash_graph.require_versioned_id('data', data_type) %}
        {% set conversions = {
            'https://hash.ai/@h/types/data-type/date/v/1': 'date',
            'https://hash.ai/@h/types/data-type/calendar-year/v/1': 'year',
            'https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1': 'number',
            'https://hash.ai/@h/types/data-type/percentage/v/1': 'number'
        } %}
        {% do rule.update({'data_type': data_type, 'transformation': conversions.get(data_type, 'direct')}) %}
    {% endif %}
    {% do rule.update({'value_sql': hash_graph.graph_value(rule) | trim,
                       'data_type_sql': hash_graph.graph_datatype(rule) | trim}) %}
    {{ return(rule) }}
{% endmacro %}

{# Compute the executable rules at parse time. Both gold projections and the UI
   read this exact object from the dbt node; neither interprets the model SQL. #}
{% macro hash_mapping(kind, type_id, rules) %}
    {% do hash_graph.require_versioned_id('entity', type_id) %}
    {% set keys = ['identity'] if kind == 'entity' else ['left', 'right'] %}
    {% if rules | length < keys | length %}
        {{ exceptions.raise_compiler_error(model.name ~ ': missing ' ~ keys) }}
    {% endif %}
    {% for rule in rules %}
        {% set role = keys[loop.index0] if loop.index0 < keys | length else 'property' %}
        {% if rule.role != role %}{{ exceptions.raise_compiler_error(model.name ~ ': expected ' ~ role) }}{% endif %}
        {% do rule.update({'model_id': model.name, 'kind': kind, 'entity_type': type_id}) %}
    {% endfor %}
    {{ return({'hash': dict(kind=kind, entity_type=type_id, rules=rules)}) }}
{% endmacro %}

{% macro entity(name, rules) %}
    {{ return(hash_graph.hash_mapping('entity', name, rules)) }}
{% endmacro %}

{% macro link(name, rules) %}
    {{ return(hash_graph.hash_mapping('link', name, rules)) }}
{% endmacro %}
