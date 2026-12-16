{% set rules = [] %}
{% if execute %}
    {% for names in export_models().values() %}
        {% for name in names %}
            {% do rules.extend(graph.nodes['model.' ~ project_name ~ '.' ~ name].meta.hash.rules) %}
        {% endfor %}
    {% endfor %}
{% endif %}

-- Keep declarations even if the corresponding table contains no rows.
SELECT unnest(from_json(
    '{{ tojson(rules) | replace("'", "''") }}',
    '[{"model_id":"varchar","kind":"varchar","entity_type":"varchar",
       "role":"varchar","property_type":"varchar","endpoint_type":"varchar",
       "inputs":["varchar"],"source_fields":["varchar"],"transformation":"varchar",
       "derivation":"varchar","data_type":"varchar","unit_map":"varchar",
       "value_sql":"varchar","data_type_sql":"varchar"}]'
), recursive := TRUE)
