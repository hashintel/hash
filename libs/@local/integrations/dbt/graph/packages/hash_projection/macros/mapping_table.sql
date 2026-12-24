{% macro mappings() %}
    {# Follow actual projection edges, independently of declared_rules() in the parity test. #}
    {% set rules = [] %}
    {% for kind, projection in [('entity', 'projected_entities'), ('link', 'projected_links')] %}
        {% do ref(projection) %}
        {% if execute %}
            {% set node = graph.nodes['model.' ~ project_name ~ '.' ~ projection] %}
            {% for parent in node.depends_on.nodes %}
                {% do rules.extend(hash_projection.mapping_rules(graph.nodes[parent], kind).values()) %}
            {% endfor %}
        {% endif %}
    {% endfor %}
    {% set types = hash_projection.data_types(rules) %}
    {% set rendered = [] %}
    {% for rule in rules %}
        {% do rendered.append(hash_projection.render_property(rule, types) if rule.role == 'property' else rule) %}
    {% endfor %}
    {{ return(hash_projection.rule_rows(rendered)) }}
{% endmacro %}

{# Break large JSON literals between records, never inside a serialized value. #}
{% macro json_rows(rows) -%}
    [
    {%- for row in rows %}
        {{ tojson(row) | replace("'", "''") }}{{ ',' if not loop.last }}
    {%- endfor %}
]
{%- endmacro %}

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
