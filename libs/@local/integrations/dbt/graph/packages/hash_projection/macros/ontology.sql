{# Read the same local JSON in the offline check and in each projection. Never query
   Graph or depend on a model having materialized before Jinja compilation. #}
{% macro ontology() %}
    {% if not execute %}{{ return(dict(data={})) }}{% endif %}
    {% set path = env_var('HASH_DBT_ONTOLOGY', 'dbt_packages/hash_projection/ontology.json') %}
    {% set query %}
        SELECT content FROM read_text('{{ path | replace("'", "''") }}')
    {% endset %}
    {% set rows = run_query(query).rows %}
    {% set document = fromjson(rows[0][0]) if rows | length == 1 else none %}
    {% if document is not mapping or not document.get('dataTypes') %}
        {{ exceptions.raise_compiler_error('Expected one ontology JSON file with nonempty dataTypes: ' ~ path) }}
    {% endif %}
    {% set catalog = dict(data=hash_projection.schema_index(document, 'data')) %}
    {# A dataTypes-only catalog selects serialization without claiming schema coverage. #}
    {% if 'entityTypes' in document or 'propertyTypes' in document %}
        {% do catalog.update(entity=hash_projection.schema_index(document, 'entity'),
                             property=hash_projection.schema_index(document, 'property')) %}
    {% endif %}
    {{ return(catalog) }}
{% endmacro %}

{% macro schema_index(document, kind) %}
    {% set key = kind ~ 'Types' %}
    {% set schemas = document.get(key) %}
    {% if schemas is not sequence or schemas is mapping or schemas is string %}
        {{ exceptions.raise_compiler_error('Expected an ontology ' ~ key ~ ' array') }}
    {% endif %}
    {% set types = {} %}
    {% for entry in schemas %}
        {# Accept plain definitions and the schema wrappers from Graph queries. #}
        {% set schema = entry.get('schema', entry) if entry is mapping else none %}
        {% if schema is not mapping or schema.get('kind', kind ~ 'Type') != kind ~ 'Type'
              or schema.get('$id') is not string or not schema['$id'] %}
            {{ exceptions.raise_compiler_error('Invalid ' ~ kind ~ ' type definition') }}
        {% endif %}
        {% if schema['$id'] in types %}
            {{ exceptions.raise_compiler_error('Duplicate ' ~ kind ~ ' type: ' ~ schema['$id']) }}
        {% endif %}
        {% do types.update({schema['$id']: schema}) %}
    {% endfor %}
    {{ return(types) }}
{% endmacro %}

{# Only the wire representation is resolved here. Graph enforces the full schema.
   A concrete type can inherit e.g. Integer's multipleOf: 1 through allOf. #}
{% macro static_conversion(data_type, owner, types, ancestors=[]) %}
    {% if data_type in ancestors %}
        {{ exceptions.raise_compiler_error(owner ~ ': cyclic data type inheritance: ' ~ data_type) }}
    {% endif %}
    {% set schema = types.get(data_type) %}
    {% if not schema %}
        {{ exceptions.raise_compiler_error(owner ~ ': unsupported static data type: ' ~ data_type) }}
    {% endif %}
    {% if not ancestors and schema.get('abstract') %}
        {{ exceptions.raise_compiler_error(owner ~ ': abstract data type: ' ~ data_type) }}
    {% endif %}
    {% set kind = schema.get('type') %}
    {% set conversion = namespace(value=kind) %}
    {% if kind == 'string' %}
        {% set conversion.value = 'date' if schema.get('format') == 'date' else 'direct' %}
    {% elif kind == 'number' and schema.get('multipleOf') == 1 %}
        {% set conversion.value = 'integer' %}
    {% elif not kind and schema.get('anyOf') %}
        {% set conversion.value = 'json' %}
    {% elif kind and kind not in ['number', 'integer', 'boolean', 'object', 'array', 'null'] %}
        {{ exceptions.raise_compiler_error(owner ~ ': unsupported JSON type: ' ~ kind) }}
    {% endif %}
    {% for parent in schema.get('allOf', []) %}
        {% set ref_id = parent['$ref'] %}
        {# Some historical units name an archived parent but still declare their own type. #}
        {% if ref_id in types or not kind %}
            {% set inherited = hash_projection.static_conversion(ref_id, owner, types, ancestors + [data_type]) %}
            {% if not conversion.value or (conversion.value == 'number' and inherited == 'integer')
                  or (conversion.value == 'direct' and inherited == 'date') %}
                {% set conversion.value = inherited %}
            {% endif %}
        {% endif %}
    {% endfor %}
    {% if not conversion.value %}
        {{ exceptions.raise_compiler_error(owner ~ ': missing JSON type: ' ~ data_type) }}
    {% endif %}
    {{ return(conversion.value) }}
{% endmacro %}
