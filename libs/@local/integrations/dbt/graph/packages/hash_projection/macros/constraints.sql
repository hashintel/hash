{# Keep shortest depths for multiple inheritance. Graph looks up the most specific
   permitted link type before considering its parents. Never substitute a newer URL. #}
{% macro lineage(id, schemas, owner, path=[]) %}
    {% if id in path %}
        {{ exceptions.raise_compiler_error(owner ~ ': cyclic type inheritance: ' ~ id) }}
    {% endif %}
    {% if id not in schemas %}
        {{ exceptions.raise_compiler_error(owner ~ ': missing ontology type: ' ~ id) }}
    {% endif %}
    {% set depths = {id: 0} %}
    {# Historical units with an explicit representation can have archived parents.
       Do not infer compatibility through ancestors absent from the snapshot. #}
    {% set explicit = schemas[id].get('kind') == 'dataType' and schemas[id].get('type') %}
    {% for parent in schemas[id].get('allOf', []) if not explicit or parent['$ref'] in schemas %}
        {% set inherited = hash_projection.lineage(parent['$ref'], schemas, owner, path + [id]) %}
        {% for ancestor, depth in inherited.items() %}
            {% if ancestor not in depths or depth + 1 < depths[ancestor] %}
                {% do depths.update({ancestor: depth + 1}) %}
            {% endif %}
        {% endfor %}
    {% endfor %}
    {{ return(depths) }}
{% endmacro %}

{% macro check_property(rule, definitions, catalog, checks) %}
    {% set owner = rule.model_id ~ '.' ~ rule.inputs[0] %}
    {% set key = rule.property_type.rsplit('v/', 1)[0] %}
    {% if not definitions or rule.property_type not in catalog.property %}
        {{ exceptions.raise_compiler_error(owner ~ ': unknown or undeclared property: ' ~ rule.property_type) }}
    {% endif %}
    {% for definition in definitions %}
        {% if definition.get('$ref') != rule.property_type %}
            {{ exceptions.raise_compiler_error(owner ~ ': expected single property at version ' ~ rule.property_type) }}
        {% endif %}
    {% endfor %}
    {% set allowed = [] %}
    {% for option in catalog.property[rule.property_type].get('oneOf', []) if '$ref' in option %}
        {% do allowed.append(option['$ref']) %}
    {% endfor %}
    {% if rule.get('data_type') %}
        {% set lineage = hash_projection.lineage(rule.data_type, catalog.data, owner) %}
        {% if not allowed | select('in', lineage) | list %}
            {{ exceptions.raise_compiler_error(
                owner ~ ': incompatible data type for ' ~ rule.property_type ~ ': ' ~ rule.data_type
            ) }}
        {% endif %}
    {% endif %}
    {% if rule.get('unit_map') %}
        {# A shared unit family may serve several properties. Restrict only units
           actually present on this property, not every code in the lookup. #}
        {% set compatible = [] %}
        {% for unit in hash_projection.projection_units() if unit.family == rule.unit_map %}
            {% do hash_projection.require_versioned_id('data', unit.type_id, owner) %}
            {% set conversion = hash_projection.static_conversion(unit.type_id, owner, catalog.data) %}
            {% set lineage = hash_projection.lineage(unit.type_id, catalog.data, owner) %}
            {% if conversion in ['number', 'integer'] and allowed | select('in', lineage) | list %}
                {% do compatible.append(unit.type_id) %}
            {% else %}
                {% do checks.invalid_units.append(dict(entity_type=rule.entity_type, key=key,
                                                       data_type=unit.type_id)) %}
            {% endif %}
        {% endfor %}
        {% if not compatible %}
            {{ exceptions.raise_compiler_error(owner ~ ': no compatible unit for ' ~ rule.property_type) }}
        {% endif %}
    {% endif %}
{% endmacro %}

{% macro check_link(model, rules, lineage, catalog, checks) %}
    {% set left = (rules | selectattr('role', 'equalto', 'left') | first).endpoint_type %}
    {% set right = (rules | selectattr('role', 'equalto', 'right') | first).endpoint_type %}
    {% set sources = hash_projection.lineage(left, catalog.entity, model) %}
    {% set targets = hash_projection.lineage(right, catalog.entity, model) %}
    {% set permitted = [] %}
    {% for ancestor, depth in lineage | dictsort(true, 'value') %}
        {% do checks.ancestors.append(dict(link_type=rules[0].entity_type, ancestor=ancestor)) %}
        {% if not permitted %}
            {% for source in sources %}
                {% set links = catalog.entity[source].get('links', {}) %}
                {% if ancestor in links %}{% do permitted.append(links[ancestor]) %}{% endif %}
            {% endfor %}
        {% endif %}
    {% endfor %}
    {% if not permitted %}
        {{ exceptions.raise_compiler_error(model ~ ': link not permitted from ' ~ left ~ ': ' ~ rules[0].entity_type) }}
    {% endif %}
    {% for constraint in permitted %}
        {% set items = constraint.get('items', {}) %}
        {% if 'oneOf' in items and not items.oneOf | map(attribute='$ref') | select('in', targets) | list %}
            {{ exceptions.raise_compiler_error(model ~ ': link destination not permitted: ' ~ right) }}
        {% endif %}
    {% endfor %}
{% endmacro %}

{% macro check_model(model, rules, catalog, checks) %}
    {% set id = rules[0].entity_type %}
    {% set lineage = hash_projection.lineage(id, catalog.entity, model) %}
    {% set is_link = 'https://blockprotocol.org/@blockprotocol/types/entity-type/link/v/1' in lineage %}
    {% if is_link != (rules[0].kind == 'link') %}
        {{ exceptions.raise_compiler_error(model ~ ': entity/link kind mismatch: ' ~ id) }}
    {% endif %}
    {% if is_link %}{% do hash_projection.check_link(model, rules, lineage, catalog, checks) %}{% endif %}
    {% set properties = {} %}
    {% set required = [] %}
    {% for ancestor in lineage %}
        {% set schema = catalog.entity[ancestor] %}
        {% do required.extend(schema.get('required', [])) %}
        {% for key, definition in schema.get('properties', {}).items() %}
            {% do properties.setdefault(key, []).append(definition) %}
        {% endfor %}
        {% for link, constraint in schema.get('links', {}).items() %}
            {% if constraint.get('minItems', 0) > 0 or 'maxItems' in constraint %}
                {% do checks.bounds.append(dict(entity_type=id, link_type=link,
                      minimum=constraint.get('minItems', 0), maximum=constraint.get('maxItems'))) %}
            {% endif %}
        {% endfor %}
    {% endfor %}
    {% set mapped = [] %}
    {% for rule in rules if rule.role == 'property' %}
        {% set key = rule.property_type.rsplit('v/', 1)[0] %}
        {% do hash_projection.check_property(rule, properties.get(key), catalog, checks) %}
        {% do mapped.append(key) %}
    {% endfor %}
    {% for key in required | unique(case_sensitive=true) %}
        {% if key not in mapped %}
            {{ exceptions.raise_compiler_error(model ~ ': missing required property mapping: ' ~ key) }}
        {% endif %}
        {% do checks.required.append(dict(entity_type=id, key=key)) %}
    {% endfor %}
{% endmacro %}
