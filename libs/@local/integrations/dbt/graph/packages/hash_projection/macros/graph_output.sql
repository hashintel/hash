{% macro projection_units() %}
    {% set units = hash_units() if hash_units is defined else [] %}
    {% for unit in units %}
        {% do hash_projection.require_versioned_id('data', unit.type_id, 'hash_units') %}
    {% endfor %}
    {{ return(units) }}
{% endmacro %}

{% macro graph_output(kind, names) %}
    {% if not names and kind == 'link' %}
        {{ return(hash_projection.empty_links()) }}
    {% endif %}
    {% set projections = [] %}
    {% set rules = [] %}
    {% for name in names %}
        {# Resolve refs during parsing too, before the graph is available. #}
        {% set relation = ref(name) %}
        {% if execute %}
            {% set mappings = hash_projection.mapping_rules(name, kind) %}
            {% do projections.append((relation, mappings)) %}
            {% do rules.extend(mappings) %}
        {% endif %}
    {% endfor %}
    {% if not execute %}{{ return('') }}{% endif %}

    {# Resolve all referenced data types in one query, not one per model. #}
    {% do hash_projection.render_properties(rules) %}
    {% set queries = [] %}
    {% for relation, mappings in projections %}
        {% set needs_units = mappings | selectattr('unit_map', 'defined') | list | length > 0 %}
        {% do queries.append(hash_projection.project_rows(relation, mappings, needs_units)) %}
    {% endfor %}
    {% set sql = hash_projection.identify_rows(kind, queries | join('\n\nUNION ALL\n\n')) %}
    {% if rules | selectattr('unit_map', 'defined') | list %}
        {% set sql = hash_projection.unit_lookup(hash_projection.projection_units()) ~ '\n\n' ~ sql %}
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
