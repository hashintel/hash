-- Pin the same definitions in the manifest and in gold, including unused dependencies.
{% set catalog = {'types': sap_ontology(), 'units': sap_units()} %}
{{ config(meta={'hash_catalog': catalog}) }}

SELECT
    value ->> 'kind' AS kind,
    value ->> '$."$id"' AS type_id,
    value AS schema
FROM json_each('{{ tojson(catalog.types) | replace("'", "''") }}')
