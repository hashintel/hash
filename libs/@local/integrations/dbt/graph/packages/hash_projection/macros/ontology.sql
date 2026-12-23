{# Read one JSON document without inferring a struct across heterogeneous schemas. #}
{% macro ontology() %}
{% set path = env_var('HASH_DBT_ONTOLOGY', 'dbt_packages/hash_projection/ontology.json') %}
WITH
    input AS (
        SELECT first(json) AS doc, count(*) AS documents
        FROM read_json_objects('{{ path | replace("'", "''") }}', format = 'unstructured')
    ),
    document AS (
        SELECT json_exists(doc, 'entityTypes') OR json_exists(doc, 'propertyTypes') AS full_catalog,
            CASE
                WHEN documents <> 1 OR json_type(doc, 'dataTypes') IS DISTINCT FROM 'ARRAY'
                    OR json_array_length(doc, 'dataTypes') = 0
                    THEN error('Expected one ontology JSON file with nonempty dataTypes')
                WHEN full_catalog AND json_type(doc, 'entityTypes') IS DISTINCT FROM 'ARRAY'
                    THEN error('Expected an ontology entityTypes array')
                WHEN full_catalog AND json_type(doc, 'propertyTypes') IS DISTINCT FROM 'ARRAY'
                    THEN error('Expected an ontology propertyTypes array')
                ELSE doc
            END AS catalog
        FROM input
    ),
    -- A lateral json_each here would join every entry on the entire catalog blob.
    entries AS (
        SELECT kind, full_catalog, unnest(json_extract(catalog, kind || 'Types')::JSON[]) AS entry
        FROM document
        CROSS JOIN (VALUES ('data'), ('entity'), ('property')) AS kinds(kind)
    ),
    definitions AS (
        SELECT kind, full_catalog, coalesce(entry -> 'schema', entry) AS definition,
            definition ->> '/$id' AS type_id
        FROM entries
    )
SELECT kind, full_catalog, definition,
    CASE
        WHEN json_type(definition, '/$id') IS DISTINCT FROM 'VARCHAR' OR type_id = ''
            OR (json_exists(definition, 'kind') AND (definition ->> 'kind') IS DISTINCT FROM kind || 'Type')
            THEN error('Invalid ' || kind || ' type definition')
        WHEN count(*) OVER (PARTITION BY kind, type_id) > 1
            THEN error('Duplicate ' || kind || ' type: ' || type_id)
        ELSE type_id
    END AS id
FROM definitions
{% endmacro %}

{# Start at requested(kind, id), not at every type in the snapshot. Keep parent order
   for representation selection and depth for link precedence. A missing parent of
   an explicitly typed historical unit provides no evidence of compatibility. #}
{% macro type_paths() %}
WITH RECURSIVE paths AS (
    SELECT kind, id, id AS ancestor, [id] AS visited, []::INTEGER[] AS path, FALSE AS cycle
    FROM requested
    UNION ALL
    SELECT p.kind, p.id, parent.id, array_append(p.visited, parent.id),
        array_append(p.path, parent.position), list_contains(p.visited, parent.id)
    FROM paths AS p
    INNER JOIN schemas AS s ON s.kind = p.kind AND s.id = p.ancestor
    CROSS JOIN LATERAL (
        SELECT key::INTEGER AS position, value ->> '/$ref' AS id
        FROM json_each(s.definition, 'allOf')
    ) AS parent
    LEFT JOIN schemas AS target ON target.kind = p.kind AND target.id = parent.id
    WHERE NOT p.cycle AND (target.id IS NOT NULL OR p.kind <> 'data'
        OR (s.definition ->> 'type') IS NULL OR parent.id IS NULL)
)
SELECT p.kind, p.id, p.ancestor, p.path, p.cycle, s.definition
FROM paths AS p
LEFT JOIN schemas AS s ON s.kind = p.kind AND s.id = p.ancestor
{% endmacro %}

{# Resolve the wire format independently of property compatibility. A concrete
   number or string can inherit a narrower integer or date constraint. #}
{% macro resolved_data_types() %}
WITH representations AS (
    SELECT id, ancestor, path, definition ->> 'type' AS format,
        CASE
            WHEN format = 'string' THEN if((definition ->> 'format') = 'date', 'date', 'direct')
            WHEN format = 'number' AND (definition -> 'multipleOf')::DOUBLE = 1 THEN 'integer'
            WHEN format IS NULL AND json_array_length(definition, 'anyOf') > 0 THEN 'json'
            ELSE format
        END AS conversion,
        CASE
            WHEN definition IS NULL THEN 'unsupported static data type: ' || coalesce(ancestor, 'missing $ref')
            WHEN cycle THEN 'cyclic data type inheritance: ' || ancestor
            WHEN path = [] AND (definition ->> 'abstract')::BOOLEAN THEN 'abstract data type: ' || id
            WHEN format NOT IN ('string', 'number', 'integer', 'boolean', 'object', 'array', 'null')
                THEN 'unsupported JSON type: ' || format
            WHEN conversion IS NULL AND coalesce(json_array_length(definition, 'allOf'), 0) = 0
                THEN 'missing JSON type: ' || ancestor
        END AS issue
    FROM paths WHERE kind = 'data'
)
SELECT id, list(DISTINCT ancestor) AS ancestors,
    first(conversion ORDER BY path) FILTER (WHERE conversion IS NOT NULL) AS base,
    CASE
        WHEN base = 'number' AND bool_or(conversion = 'integer') THEN 'integer'
        WHEN base = 'direct' AND bool_or(conversion = 'date') THEN 'date'
        ELSE base
    END AS conversion,
    first(issue ORDER BY path) FILTER (WHERE issue IS NOT NULL) AS issue
FROM representations GROUP BY id
{% endmacro %}

{% macro data_types(rules) %}
    {% set ids = rules | selectattr('data_type', 'defined') | map(attribute='data_type') | list %}
    {% if not execute or not ids %}{{ return({}) }}{% endif %}
    {% set query %}
        WITH
            schemas AS MATERIALIZED ({{ hash_projection.ontology() }}),
            requested AS (
                SELECT DISTINCT 'data' AS kind, value ->> '$' AS id
                FROM json_each('{{ hash_projection.json_rows(ids) }}')
            ),
            paths AS ({{ hash_projection.type_paths() }}),
            resolved AS ({{ hash_projection.resolved_data_types() }})
        SELECT id, conversion, issue FROM resolved
    {% endset %}
    {% set types = {} %}
    {% for id, conversion, issue in run_query(query).rows %}
        {% do types.update({id: (conversion, issue)}) %}
    {% endfor %}
    {{ return(types) }}
{% endmacro %}
