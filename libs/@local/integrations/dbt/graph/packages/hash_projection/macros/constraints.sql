{# Shared by the offline operation and the gold row test. All inputs are local:
   dbt declarations, the unit lookup and the ontology snapshot, never vendor rows. #}
{% macro projection_contract(rules) %}
    schemas AS MATERIALIZED ({{ hash_projection.ontology() }}),
    declared AS ({{ hash_projection.rule_rows(rules) }}),
    units AS (
        SELECT value ->> 'family' AS family, value ->> 'type_id' AS type_id
        FROM json_each('{{ hash_projection.json_rows(hash_projection.projection_units()) }}')
    ),

    -- Data-only catalogs specify serialization, not entity constraints.
    models AS (
        SELECT model_id, kind, entity_type,
            max(endpoint_type) FILTER (WHERE role = 'left') AS source_type,
            max(endpoint_type) FILTER (WHERE role = 'right') AS target_type
        FROM declared
        WHERE EXISTS (SELECT 1 FROM schemas WHERE full_catalog)
        GROUP BY model_id, kind, entity_type
    ),

    -- Include endpoints even if they don't have their own mapped model.
    roots AS (
        SELECT model_id, unnest([entity_type, source_type, target_type]) AS id FROM models
    ),
    requested AS (
        SELECT 'entity' AS kind, id FROM roots WHERE id IS NOT NULL
        UNION
        SELECT 'data', data_type FROM declared WHERE data_type IS NOT NULL
        UNION
        SELECT 'data', u.type_id FROM units AS u
        INNER JOIN declared AS d ON d.unit_map = u.family
        INNER JOIN models USING (model_id)
    ),
    paths AS ({{ hash_projection.type_paths() }}),
    data_types AS ({{ hash_projection.resolved_data_types() }}),

    -- Keep one shortest path per ancestor. A diamond must not double-count links.
    ancestors AS (
        SELECT id AS entity_type, ancestor, definition, len(path) AS depth, path
        FROM paths WHERE kind = 'entity'
        QUALIFY row_number() OVER (PARTITION BY id, ancestor ORDER BY len(path), path) = 1
    ),
    required AS (
        SELECT DISTINCT a.entity_type, r.value ->> '$' AS key
        FROM ancestors AS a CROSS JOIN json_each(a.definition, 'required') AS r
    ),
    properties AS (
        SELECT d.*, d.model_id || '.' || d.inputs[1] AS owner,
            regexp_replace(d.property_type, 'v/[0-9]+$', '') AS key,
            json_extract_string(p.definition, '$.oneOf[*].$ref') AS allowed
        FROM declared AS d
        INNER JOIN models USING (model_id)
        LEFT JOIN schemas AS p ON p.kind = 'property' AND p.id = d.property_type
        WHERE d.role = 'property'
    ),
    definitions AS (
        SELECT a.entity_type, prop.key, prop.value ->> '/$ref' AS property_type
        FROM ancestors AS a
        CROSS JOIN json_each(a.definition, 'properties') AS prop
    ),

    -- Check static types directly. For a shared unit family, at least one unit
    -- must be compatible; the row test checks which ones were actually used.
    candidates AS (
        SELECT p.*, coalesce(p.data_type, u.type_id) AS candidate,
            t.issue, t.conversion,
            list_has_any(t.ancestors, p.allowed)
            AND (p.unit_map IS NULL OR t.conversion IN ('integer', 'number')) AS compatible
        FROM properties AS p
        LEFT JOIN units AS u ON u.family = p.unit_map
        LEFT JOIN data_types AS t ON t.id = coalesce(p.data_type, u.type_id)
    ),

    permissions AS (
        SELECT a.entity_type, link.key AS link_type, link.value AS constraint_json
        FROM ancestors AS a
        CROSS JOIN json_each(a.definition, 'links') AS link
    ),
    -- Use the most specific permitted link, breaking ties in allOf order.
    -- All source ancestors that constrain this same link still apply.
    permitted AS (
        SELECT m.model_id, m.target_type, p.constraint_json -> 'items' AS items
        FROM models AS m
        INNER JOIN ancestors AS a ON a.entity_type = m.entity_type
        INNER JOIN permissions AS p ON p.entity_type = m.source_type AND p.link_type = a.ancestor
        QUALIFY dense_rank() OVER (PARTITION BY m.model_id ORDER BY a.depth, a.path) = 1
    ),

    violations AS (
        SELECT r.model_id || CASE WHEN p.cycle THEN ': cyclic type inheritance: '
            ELSE ': missing ontology type: ' END || coalesce(p.ancestor, 'missing $ref') AS issue
        FROM roots AS r INNER JOIN paths AS p USING (id)
        WHERE p.kind = 'entity' AND (p.cycle OR p.definition IS NULL)

        UNION ALL
        SELECT d.model_id || '.' || d.inputs[1] || ': ' || t.issue
        FROM declared AS d INNER JOIN data_types AS t ON d.data_type = t.id
        WHERE t.issue IS NOT NULL

        UNION ALL
        SELECT m.model_id || ': entity/link kind mismatch: ' || m.entity_type
        FROM models AS m
        WHERE (m.kind = 'link') <> EXISTS (
            SELECT 1 FROM ancestors AS a WHERE a.entity_type = m.entity_type
                AND a.ancestor = 'https://blockprotocol.org/@blockprotocol/types/entity-type/link/v/1'
        )

        UNION ALL
        SELECT p.owner || CASE
            WHEN d.key IS NULL OR p.allowed IS NULL THEN ': unknown or undeclared property: '
            ELSE ': expected single property at version '
        END || p.property_type
        FROM properties AS p
        LEFT JOIN definitions AS d USING (entity_type, key)
        WHERE p.allowed IS NULL OR d.property_type IS DISTINCT FROM p.property_type

        UNION ALL
        SELECT m.model_id || ': missing required property mapping: ' || r.key
        FROM models AS m
        INNER JOIN required AS r USING (entity_type)
        ANTI JOIN properties AS p ON p.model_id = m.model_id AND p.key = r.key

        UNION ALL
        SELECT owner || ': ' || issue
        FROM candidates WHERE unit_map IS NOT NULL AND issue IS NOT NULL

        UNION ALL
        SELECT owner || ': incompatible data type for ' || property_type || ': ' || candidate
        FROM candidates WHERE unit_map IS NULL AND issue IS NULL AND allowed IS NOT NULL AND compatible IS NOT TRUE

        UNION ALL
        SELECT owner || ': no compatible unit for ' || property_type
        FROM candidates WHERE unit_map IS NOT NULL
        GROUP BY owner, property_type HAVING bool_or(compatible) IS NOT TRUE

        UNION ALL
        SELECT model_id || ': link not permitted from ' || source_type || ': ' || entity_type
        FROM models ANTI JOIN permitted USING (model_id)
        WHERE kind = 'link'

        UNION ALL
        SELECT p.model_id || ': link destination not permitted: ' || p.target_type
        FROM permitted AS p
        WHERE json_exists(p.items, 'oneOf') AND NOT EXISTS (
            SELECT 1 FROM ancestors AS a WHERE a.entity_type = p.target_type
                AND list_contains(json_extract_string(p.items, '$.oneOf[*].$ref'), a.ancestor)
        )
    )
{% endmacro %}
