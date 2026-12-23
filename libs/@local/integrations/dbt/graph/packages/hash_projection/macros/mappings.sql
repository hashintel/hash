{% macro require_versioned_id(kind, url, owner) %}
    {% set pattern = "https://[^/?#'\\s]+(?:/[^/?#'\\s]+)*/types/" ~ kind ~ "-type/[^/?#'\\s]+/v/[1-9][0-9]*" %}
    {% if url is not string or not modules.re.fullmatch(pattern, url) %}
        {{ exceptions.raise_compiler_error(owner ~ ': expected a full versioned ' ~ kind ~ ' type URL, got ' ~ url) }}
    {% endif %}
{% endmacro %}

{% macro require_fields(mapping, fields, owner) %}
    {% if mapping is not mapping or mapping.keys() | list | sort != fields | sort %}
        {{ exceptions.raise_compiler_error(owner ~ ': expected exactly these mapping fields: ' ~ fields) }}
    {% endif %}
{% endmacro %}

{% macro property_rule(model_id, column, prop) %}
    {% set owner = model_id ~ '.' ~ column %}
    {% if prop is not mapping or 'property_type' not in prop or prop | length != 2
          or not ('data_type' in prop or 'quantity' in prop or 'currency' in prop) %}
        {{ exceptions.raise_compiler_error(
            owner ~ ': expected property_type and exactly one of data_type, quantity or currency'
        ) }}
    {% endif %}
    {% do hash_projection.require_versioned_id('property', prop.property_type, owner) %}
    {% set rule = dict(role='property', inputs=[column], property_type=prop.property_type, model_id=model_id) %}
    {% if 'data_type' in prop %}
        {% do hash_projection.require_versioned_id('data', prop.data_type, owner) %}
        {% do rule.update({'data_type': prop.data_type}) %}
    {% else %}
        {% set family = 'currency' if 'currency' in prop else 'quantity' %}
        {% if prop[family] is not string or not prop[family] | trim %}
            {{ exceptions.raise_compiler_error(owner ~ ': expected a nonempty ' ~ family ~ ' column') }}
        {% endif %}
        {% do rule.inputs.append(prop[family]) %}
        {% do rule.update({'unit_map': family, 'transformation': 'measure'}) %}
    {% endif %}
    {{ return(rule) }}
{% endmacro %}

{# Only the projections and gold.mappings need SQL expressions. Checks use the
   declarations directly, so they don't have to render a projection first. #}
{% macro render_properties(rules) %}
    {% set types = hash_projection.data_types(rules) %}
    {% for rule in rules if rule.role == 'property' %}
        {% if rule.data_type is defined %}
            {% set conversion, issue = types[rule.data_type] %}
            {% if issue %}
                {{ exceptions.raise_compiler_error(rule.model_id ~ '.' ~ rule.inputs[0] ~ ': ' ~ issue) }}
            {% endif %}
            {% do rule.update(transformation=conversion) %}
        {% endif %}
        {% do rule.update(value_sql=hash_projection.graph_value(rule) | trim,
                          data_type_sql=hash_projection.graph_datatype(rule) | trim) %}
    {% endfor %}
{% endmacro %}

{% macro mapping_rules(name, kind) %}
    {% set node = graph.nodes['model.' ~ project_name ~ '.' ~ name] %}
    {% set mapping = node.meta.hash %}
    {% if mapping is not mapping or kind not in ['entity', 'link'] or mapping.kind != kind %}
        {{ exceptions.raise_compiler_error(name ~ ': expected an entity or link mapping of kind ' ~ kind) }}
    {% endif %}
    {% set keys = ['identity'] if kind == 'entity' else ['left', 'right'] %}
    {% do hash_projection.require_fields(mapping, ['kind', 'entity_type'] + keys, name) %}
    {% do hash_projection.require_versioned_id('entity', mapping.entity_type, name) %}
    {% set rules = [] %}
    {% if kind == 'entity' %}
        {% do rules.append(hash_projection.key_rule(name, 'identity', mapping.identity)) %}
    {% else %}
        {% for role in ['left', 'right'] %}
            {% set side = mapping[role] %}
            {% do hash_projection.require_fields(side, ['identity', 'entity_type'], name ~ '.' ~ role) %}
            {% do rules.append(hash_projection.key_rule(name, role, side.identity, side.entity_type)) %}
        {% endfor %}
    {% endif %}
    {% set properties = [] %}
    {% for column in node.columns.values() %}
        {% if column.meta.hash is defined %}
            {% set rule = hash_projection.property_rule(name, column.name, column.meta.hash) %}
            {# Graph keys properties by base URL, regardless of the declared version. #}
            {% set base = rule.property_type.rsplit('v/', 1)[0] %}
            {% if base in properties %}
                {{ exceptions.raise_compiler_error(name ~ ': duplicate property mapping for ' ~ base) }}
            {% endif %}
            {% do properties.append(base) %}
            {% do rules.append(rule) %}
        {% endif %}
    {% endfor %}
    {% for rule in rules %}
        {% do rule.update({'model_id': name, 'kind': kind, 'entity_type': mapping.entity_type}) %}
    {% endfor %}
    {{ return(rules) }}
{% endmacro %}
