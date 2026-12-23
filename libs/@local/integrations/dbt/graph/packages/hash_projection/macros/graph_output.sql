{% macro projection_units() %}
    {{ return(hash_units() if hash_units is defined else []) }}
{% endmacro %}

{% macro graph_output(kind, names) %}
    {% if not names and kind == 'link' %}
        {{ return(hash_projection.empty_links()) }}
    {% endif %}
    {% set types = hash_projection.ontology().data %}
    {% set queries = [] %}
    {% set state = namespace(needs_units=false) %}
    {% for name in names %}
        {# Resolve refs during parsing too, before the graph is available. #}
        {% set relation = ref(name) %}
        {% if execute %}
            {% set rules = hash_projection.mapping_rules(name, kind, types) %}
            {% set needs_units = rules | selectattr('unit_map', 'defined') | list | length > 0 %}
            {% if needs_units %}{% set state.needs_units = true %}{% endif %}
            {% do queries.append(hash_projection.project_rows(relation, rules, needs_units)) %}
        {% endif %}
    {% endfor %}
    {% if not execute %}{{ return('') }}{% endif %}
    {% set sql = hash_projection.identify_rows(kind, queries | join('\n\nUNION ALL\n\n')) %}
    {% if state.needs_units %}
        {% set units = hash_projection.projection_units() %}
        {% for unit in units %}
            {% do hash_projection.require_versioned_id('data', unit.type_id, 'hash_units') %}
        {% endfor %}
        {% set sql = hash_projection.unit_lookup(units) ~ '\n\n' ~ sql %}
    {% endif %}
    {{ return(sql) }}
{% endmacro %}

{% macro empty_links() -%}
SELECT
    NULL::VARCHAR AS left_type,
    NULL::VARCHAR AS left_id,
    NULL::VARCHAR AS right_type,
    NULL::VARCHAR AS right_id,
    NULL::VARCHAR AS link_type,
    NULL::JSON AS properties,
    NULL::UUID AS entity_uuid,
    NULL::JSON AS link_data
WHERE FALSE
{%- endmacro %}

{% macro unit_lookup(units) -%}
WITH units AS (
    SELECT map_from_entries(list(row(
        (value ->> 'family') || ':' || (value ->> 'code'), value ->> 'type_id'
    ))) AS types
    FROM json_each('{{ hash_projection.json_rows(units) | indent(4) }}')
)
{%- endmacro %}
