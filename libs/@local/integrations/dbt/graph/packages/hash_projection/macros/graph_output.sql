{% macro projection_units() %}
    {{ return(hash_units() if hash_units is defined else []) }}
{% endmacro %}

{% macro graph_output(kind, names) %}
    {% if not names and kind == 'link' %}
        SELECT
            NULL::VARCHAR AS left_type,
            NULL::VARCHAR AS left_id,
            NULL::VARCHAR AS right_type,
            NULL::VARCHAR AS right_id,
            NULL::VARCHAR AS link_type,
            NULL::JSON AS properties
        WHERE FALSE
    {% else %}
        {% set units = hash_projection.projection_units() %}
        {% for unit in units %}
            {% do hash_projection.require_versioned_id('data', unit.type_id, 'hash_units') %}
        {% endfor %}
        {% if execute %}
        WITH units AS (
            SELECT map_from_entries(list(row(
                (value ->> 'family') || ':' || (value ->> 'code'), value ->> 'type_id'
            ))) AS types
            FROM json_each('{{ tojson(units) | replace("'", "''") }}')
        )
    {% endif %}
        {% for name in names %}
            {% set relation = ref(name) %}
            {% if execute %}
                {{ hash_projection.project_rows(relation, hash_projection.mapping_rules(name, kind)) }}
                {% if not loop.last %}union all{% endif %}
            {% endif %}
        {% endfor %}
    {% endif %}
{% endmacro %}
