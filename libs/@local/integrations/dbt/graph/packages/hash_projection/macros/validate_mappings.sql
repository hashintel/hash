{# Visit every declaration, independently of which models the integration
   actually projected. This needs the complete graph, not a warehouse. #}
{% macro declared_rules() %}
    {% set rules = [] %}
    {% if execute %}
        {% for node in graph.nodes.values() if node.resource_type == 'model' and node.package_name == project_name %}
            {% if node.meta.hash is defined %}
                {% do rules.extend(hash_projection.mapping_rules(node.name, node.meta.hash.kind)) %}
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

{% macro validate_mappings() %}
    {% do hash_projection.integration_instance() %}
    {% set rules = hash_projection.declared_rules() %}
    {% set query %}
        WITH {{ hash_projection.projection_contract(rules) }}
        SELECT DISTINCT issue FROM violations ORDER BY issue
    {% endset %}
    {% set errors = run_query(query).columns[0].values() %}
    {% if errors %}{{ exceptions.raise_compiler_error(errors | join('\n')) }}{% endif %}
    {{ log('Validated ' ~ rules | length ~ ' HASH mapping rules', info=true) }}
{% endmacro %}
