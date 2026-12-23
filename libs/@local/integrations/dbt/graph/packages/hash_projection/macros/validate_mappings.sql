{# Visit every declaration, independently of which models the integration
   actually projected. This needs the complete graph, not a warehouse. #}
{% macro declared_rules(types=none) %}
    {% set rules = [] %}
    {% if execute %}
        {% if types is none %}{% set types = hash_projection.ontology().data %}{% endif %}
        {% for node in graph.nodes.values() if node.resource_type == 'model' and node.package_name == project_name %}
            {% if node.meta.hash is defined %}
                {% do rules.extend(hash_projection.mapping_rules(node.name, node.meta.hash.kind, types)) %}
            {% else %}
                {% for column in node.columns.values() if column.meta.hash is defined %}
                    {{ exceptions.raise_compiler_error(
                        node.name ~ '.' ~ column.name ~ ': column mapping without a model mapping'
                    ) }}
                {% endfor %}
            {% endif %}
        {% endfor %}
        {% if not rules %}{{ exceptions.raise_compiler_error('Missing mapped outputs') }}{% endif %}
    {% endif %}
    {{ return(rules) }}
{% endmacro %}

{% macro projection_contract() %}
    {% set catalog = hash_projection.ontology() %}
    {% set rules = hash_projection.declared_rules(catalog.data) %}
    {% set checks = dict(rules=rules, required=[], bounds=[], ancestors=[], invalid_units=[]) %}
    {% if 'entity' in catalog %}
        {% for model, mappings in rules | groupby('model_id') %}
            {% do hash_projection.check_model(model, mappings, catalog, checks) %}
        {% endfor %}
    {% endif %}
    {{ return(checks) }}
{% endmacro %}

{% macro validate_mappings() %}
    {% do hash_projection.integration_instance() %}
    {% set checks = hash_projection.projection_contract() %}
    {{ log('Validated ' ~ checks.rules | length ~ ' HASH mapping rules', info=true) }}
{% endmacro %}
