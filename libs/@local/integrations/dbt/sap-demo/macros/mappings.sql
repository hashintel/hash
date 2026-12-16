{# Resolve the pinned @h v1 shorthand. Other namespaces and versions use a full ID. #}
{% macro hash_type(kind, name) %}
    {% if name.startswith('https://') %}{{ return(name) }}{% endif %}
    {% set block_protocol = kind == 'data' and name in ['text', 'number'] %}
    {% set root = 'https://blockprotocol.org/@blockprotocol' if block_protocol else 'https://hash.ai/@h' %}
    {{ return(root ~ '/types/' ~ kind ~ '-type/' ~ name ~ '/v/1') }}
{% endmacro %}

{% macro hash_field(role, column, sources, derivation) %}
    {{ return(dict(role=role, inputs=[column], source_fields=[sources] if sources is string else sources,
                   derivation=derivation, transformation='direct', value_sql='r.' ~ adapter.quote(column) ~ '::varchar')) }}
{% endmacro %}

{% macro hash_identity(column, sources, derivation=none) %}
    {{ return(hash_field('identity', column, sources, derivation)) }}
{% endmacro %}

{% macro hash_left(entity, column, sources, derivation=none) %}
    {{ return(dict(hash_field('left', column, sources, derivation), endpoint_type=hash_type('entity', entity))) }}
{% endmacro %}

{% macro hash_right(entity, column, sources, derivation=none) %}
    {{ return(dict(hash_field('right', column, sources, derivation), endpoint_type=hash_type('entity', entity))) }}
{% endmacro %}

{% macro hash_property(name, column, sources, derivation=none, data_type=none, currency=none, quantity=none) %}
    {% if (currency and quantity) or (data_type and (currency or quantity)) %}
        {{ exceptions.raise_compiler_error(model.name ~ ': choose one data type, currency or quantity for ' ~ column) }}
    {% endif %}
    {% set rule = hash_field('property', column, sources, derivation) %}
    {% do rule.update({'property_type': hash_type('property', name), 'model_id': model.name}) %}
    {% if currency or quantity %}
        {% do rule.inputs.append(currency or quantity) %}
        {% do rule.update({'unit_map': 'currency' if currency else 'quantity', 'transformation': 'measure'}) %}
    {% else %}
        {% set type_id = hash_type('data', data_type or 'text') %}
        {% set conversions = {hash_type('data', 'date'): 'date', hash_type('data', 'calendar-year'): 'year',
                              hash_type('data', 'number'): 'number', hash_type('data', 'percentage'): 'number'} %}
        {% do rule.update({'data_type': type_id, 'transformation': conversions.get(type_id, 'direct')}) %}
    {% endif %}
    {% do rule.update({'value_sql': graph_value(rule) | trim, 'data_type_sql': graph_datatype(rule) | trim}) %}
    {{ return(rule) }}
{% endmacro %}

{# Compute the executable rules at parse time. Both gold projections and the UI
   read this exact object from the dbt node; neither interprets the model SQL. #}
{% macro hash_mapping(kind, name, rules) %}
    {% set type_id = hash_type('entity', name) %}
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

{% macro hash_entity(name, rules) %}
    {{ return(hash_mapping('entity', name, rules)) }}
{% endmacro %}

{% macro hash_link(name, rules) %}
    {{ return(hash_mapping('link', name, rules)) }}
{% endmacro %}

{% macro graph_output(kind) %}
    {% if execute %}
        WITH units AS (
            SELECT map_from_entries(list(row(
                (value ->> 'family') || ':' || (value ->> 'code'), value ->> 'type_id'
            ))) AS types
            FROM json_each('{{ tojson(sap_units()) | replace("'", "''") }}')
        )
    {% endif %}
    {% for name in export_models()[kind] %}
        {% set relation = ref(name) %}
        {% if execute %}
            {% set mapping = graph.nodes['model.' ~ project_name ~ '.' ~ name].meta.hash %}
            {% if mapping.kind != kind %}{{ exceptions.raise_compiler_error('Wrong output kind: ' ~ name) }}{% endif %}
            {{ project_rows(relation, mapping.rules) }}
            {% if not loop.last %}union all{% endif %}
        {% endif %}
    {% endfor %}
{% endmacro %}

{% macro generate_schema_name(custom_schema_name, node) -%}
    {{ custom_schema_name if custom_schema_name else target.schema }}
{%- endmacro %}
