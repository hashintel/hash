{% macro versioned_id_pattern(kind) %}
    {{ return("https://[^/?#'\\s]+(?:/[^/?#'\\s]+)*/types/" ~ kind ~ "-type/[^/?#'\\s]+/v/[1-9][0-9]*") }}
{% endmacro %}

{# Guard SQL literals even when a caller renders the macros without dbt check. #}
{% macro require_versioned_id(kind, url, owner) %}
    {% if url is not string or not modules.re.fullmatch(hash_projection.versioned_id_pattern(kind), url) %}
        {{ exceptions.raise_compiler_error(owner ~ ': expected a full versioned ' ~ kind ~ ' type URL, got ' ~ url) }}
    {% endif %}
{% endmacro %}

{# Key rules by role and properties by their unversioned Graph key. #}
{% macro mapping_rules(node, kind) %}
    {% set mapping = node.meta.hash %}
    {% if mapping is not mapping or kind not in ['entity', 'link'] or mapping.kind != kind %}
        {{ exceptions.raise_compiler_error(node.name ~ ': expected an entity or link mapping of kind ' ~ kind) }}
    {% endif %}
    {% do hash_projection.require_versioned_id('entity', mapping.entity_type, node.name) %}
    {% set model = dict(model_id=node.name, kind=kind, entity_type=mapping.entity_type) %}
    {% if kind == 'entity' %}
        {% set rules = dict(identity=hash_projection.key_rule(model, 'identity', mapping.identity)) %}
    {% else %}
        {% set rules = dict(
            left=hash_projection.key_rule(model, 'left', mapping.left.identity, mapping.left.entity_type),
            right=hash_projection.key_rule(model, 'right', mapping.right.identity, mapping.right.entity_type)
        ) %}
    {% endif %}
    {% if 'decision_at' in mapping %}
        {% set column = mapping.decision_at %}
        {% do rules.update(decision_at=dict(model, role='decision_at', inputs=[column],
             transformation='timestamp', value_sql='r.' ~ adapter.quote(column) ~ '::timestamptz')) %}
    {% endif %}
    {% for column in node.columns.values() if column.meta.hash is defined %}
        {% set rule = hash_projection.property_rule(model, column.name, column.meta.hash) %}
        {% set base = rule.property_type.rsplit('v/', 1)[0] %}
        {% if base in rules %}
            {{ exceptions.raise_compiler_error(node.name ~ ': duplicate property mapping for ' ~ base) }}
        {% endif %}
        {% do rules.update({base: rule}) %}
    {% endfor %}
    {{ return(rules) }}
{% endmacro %}

{% macro property_rule(model, column, prop) %}
    {% set owner = model.model_id ~ '.' ~ column %}
    {% if prop is not mapping or 'property_type' not in prop or prop | length != 2
          or not ('data_type' in prop or 'quantity' in prop or 'currency' in prop) %}
        {{ exceptions.raise_compiler_error(
            owner ~ ': expected property_type and exactly one of data_type, quantity or currency'
        ) }}
    {% endif %}
    {% do hash_projection.require_versioned_id('property', prop.property_type, owner) %}
    {% set rule = dict(model, role='property', property_type=prop.property_type) %}
    {% if 'data_type' in prop %}
        {% do hash_projection.require_versioned_id('data', prop.data_type, owner) %}
        {{ return(dict(rule, inputs=[column], data_type=prop.data_type)) }}
    {% endif %}
    {% set family = 'currency' if 'currency' in prop else 'quantity' %}
    {% if prop[family] is not string or not prop[family] | trim %}
        {{ exceptions.raise_compiler_error(owner ~ ': expected a nonempty ' ~ family ~ ' column') }}
    {% endif %}
    {{ return(dict(rule, inputs=[column, prop[family]], unit_map=family, transformation='measure')) }}
{% endmacro %}

{# Only the projections and gold.mappings need SQL. Leave declarations unchanged. #}
{% macro render_property(rule, types) %}
    {% if rule.data_type is defined %}
        {% set conversion, issue = types[rule.data_type] %}
        {% if issue %}
            {{ exceptions.raise_compiler_error(rule.model_id ~ '.' ~ rule.inputs[0] ~ ': ' ~ issue) }}
        {% endif %}
        {% set rule = dict(rule, transformation=conversion) %}
    {% endif %}
    {{ return(dict(rule, value_sql=hash_projection.graph_value(rule) | trim,
                         data_type_sql=hash_projection.graph_datatype(rule) | trim)) }}
{% endmacro %}
