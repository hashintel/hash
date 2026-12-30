{% macro graph_output(kind, names) %}
    {% if not names and kind == 'link' %}{{ return(hash_projection.empty_links()) }}{% endif %}
    {% set projections = [] %}
    {% set rules = [] %}
    {% for name in names %}
        {# Resolve refs during parsing too, before the graph is available. #}
        {% set relation = ref(name) %}
        {% if execute %}
            {% set node = graph.nodes['model.' ~ project_name ~ '.' ~ name] %}
            {% set mapping = hash_projection.mapping_rules(node, kind) %}
            {% do projections.append((relation, mapping)) %}
            {% do rules.extend(mapping.values()) %}
        {% endif %}
    {% endfor %}
    {% if not execute %}{{ return('') }}{% endif %}
    {{ return(hash_projection.projection_sql(kind, projections, rules)) }}
{% endmacro %}

{# One type lookup for the whole projection, not one per model. #}
{% macro projection_sql(kind, projections, rules) -%}
    {% set types = hash_projection.data_types(rules) -%}
    {% if rules | selectattr('unit_map', 'defined') | list -%}
WITH units AS (
    SELECT map_from_entries(list(row(family || ':' || code, type_id))) AS types
    FROM (
        {{ hash_projection.unit_rows() | indent(8) }}
    )
)

{% endif -%}
SELECT
    projected.*,
    {% if kind == 'entity' -%}
        {{ hash_projection.graph_uuid('entity_type', 'source_id') }} AS entity_uuid
    {%- else -%}
        {{ hash_projection.link_uuid() }} AS entity_uuid,
        {{ hash_projection.link_data(hash_projection.graph_uuid('left_type', 'left_id'),
                                     hash_projection.graph_uuid('right_type', 'right_id')) }} AS link_data
    {%- endif %}
FROM (
    {% for relation, mapping in projections -%}
        {{ hash_projection.project_rows(relation, mapping, types) | indent(4) }}
        {{- '\n\n    UNION ALL\n\n    ' if not loop.last }}
    {%- endfor %}
) AS projected
{%- endmacro %}

{% macro empty_links() -%}
SELECT
    NULL::VARCHAR AS left_type,
    NULL::VARCHAR AS left_id,
    NULL::VARCHAR AS right_type,
    NULL::VARCHAR AS right_id,
    NULL::VARCHAR AS link_type,
    NULL::TIMESTAMPTZ AS decision_at,
    NULL::JSON AS properties,
    NULL::UUID AS entity_uuid,
    NULL::JSON AS link_data
WHERE FALSE
{%- endmacro %}

{% macro unit_rows() -%}
    {% set units = hash_units() if hash_units is defined else [] -%}
    {% for unit in units -%}
        {% do hash_projection.require_versioned_id('data', unit.type_id, 'hash_units') -%}
    {% endfor -%}
SELECT unnest(from_json(
    '{{ hash_projection.json_rows(units) | indent(4) }}',
    '[{"family":"varchar","code":"varchar","type_id":"varchar"}]'
), recursive := TRUE)
{%- endmacro %}
