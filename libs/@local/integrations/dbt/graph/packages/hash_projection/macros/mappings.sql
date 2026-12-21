{% macro require_versioned_id(kind, url, owner) %}
    {% set pattern = "https://[^/?#'\\s]+(?:/[^/?#'\\s]+)*/types/" ~ kind ~ "-type/[^/?#'\\s]+/v/[1-9][0-9]*" %}
    {% if url is not string or not modules.re.fullmatch(pattern, url) %}
        {{ exceptions.raise_compiler_error(owner ~ ': expected a full versioned ' ~ kind ~ ' type URL, got ' ~ url) }}
    {% endif %}
{% endmacro %}

{% macro property_rule(model_id, column, prop) %}
    {% set owner = model_id ~ '.' ~ column %}
    {% do hash_projection.require_versioned_id('property', prop.property_type, owner) %}
    {% set rule = dict(role='property', inputs=[column], property_type=prop.property_type, model_id=model_id) %}
    {% if 'data_type' in prop %}
        {% do hash_projection.require_versioned_id('data', prop.data_type, owner) %}
        {% set conversions = {
            'https://hash.ai/@h/types/data-type/date/v/1': 'date',
            'https://hash.ai/@h/types/data-type/calendar-year/v/1': 'year',
            'https://blockprotocol.org/@blockprotocol/types/data-type/number/v/1': 'number',
            'https://hash.ai/@h/types/data-type/percentage/v/1': 'number'
        } %}
        {% do rule.update({'data_type': prop.data_type, 'transformation': conversions.get(prop.data_type, 'direct')}) %}
    {% else %}
        {% set family = 'currency' if 'currency' in prop else 'quantity' %}
        {% do rule.inputs.append(prop[family]) %}
        {% do rule.update({'unit_map': family, 'transformation': 'measure'}) %}
    {% endif %}
    {% do rule.update({'value_sql': hash_projection.graph_value(rule) | trim,
                       'data_type_sql': hash_projection.graph_datatype(rule) | trim}) %}
    {{ return(rule) }}
{% endmacro %}

{# Both projections and gold.mappings use the same executable rules. The standalone
   manifest contains only the native model and column declarations. #}
{% macro mapping_rules(name, kind) %}
    {% set node = graph.nodes['model.' ~ project_name ~ '.' ~ name] %}
    {% set mapping = node.meta.hash %}
    {% do hash_projection.require_versioned_id('entity', mapping.entity_type, name) %}
    {% if mapping.kind != kind %}{{ exceptions.raise_compiler_error('Wrong output kind: ' ~ name) }}{% endif %}
    {% set rules = [] %}
    {% if kind == 'entity' %}
        {% do rules.append(hash_projection.key_rule(name, 'identity', mapping.identity)) %}
    {% else %}
        {% for role in ['left', 'right'] %}
            {% set side = mapping[role] %}
            {% do rules.append(hash_projection.key_rule(name, role, side.identity, side.entity_type)) %}
        {% endfor %}
    {% endif %}
    {% for column in node.columns.values() %}
        {% if column.meta.hash is defined %}
            {% do rules.append(hash_projection.property_rule(name, column.name, column.meta.hash)) %}
        {% endif %}
    {% endfor %}
    {% for rule in rules %}
        {% do rule.update({'model_id': name, 'kind': kind, 'entity_type': mapping.entity_type}) %}
    {% endfor %}
    {{ return(rules) }}
{% endmacro %}
