{% macro mappings() %}
    {% set types = hash_projection.ontology().data %}
    {# Read declarations at execution, after dbt has resolved the explicit refs. #}
    {% set rules = [] %}
    {% for kind, projection in [('entity', 'projected_entities'), ('link', 'projected_links')] %}
        {% do ref(projection) %}
        {% if execute %}
            {% set node = graph.nodes['model.' ~ project_name ~ '.' ~ projection] %}
            {% for parent in node.depends_on.nodes %}
                {% do rules.extend(hash_projection.mapping_rules(graph.nodes[parent].name, kind, types)) %}
            {% endfor %}
        {% endif %}
    {% endfor %}

    {{ return(hash_projection.rule_rows(rules)) }}
{% endmacro %}

{# Break large JSON literals between records, never inside a serialized value. #}
{% macro json_rows(rows) %}
    {% set lines = [] %}
    {% for row in rows %}
        {% do lines.append(tojson(row) | replace("'", "''")) %}
    {% endfor %}
    {{ return('[\n    ' ~ lines | join(',\n    ') ~ '\n]' if lines else '[]') }}
{% endmacro %}

{# Keep declarations even if the corresponding table contains no rows. #}
{% macro rule_rows(rules) -%}
SELECT unnest(from_json(
    '{{ hash_projection.json_rows(rules) | indent(4) }}',
    '[{"model_id":"varchar","kind":"varchar","entity_type":"varchar",
       "role":"varchar","property_type":"varchar","endpoint_type":"varchar",
       "inputs":["varchar"],"transformation":"varchar",
       "data_type":"varchar","unit_map":"varchar",
       "value_sql":"varchar","data_type_sql":"varchar"}]'
), recursive := TRUE)
{%- endmacro %}
