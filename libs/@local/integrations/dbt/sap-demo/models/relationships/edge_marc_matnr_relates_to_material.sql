{{ config(meta=hash_link('has-material', [
    hash_left('site-material-data', '_sap_id', ['MARC.MATNR', 'MARC.WERKS'], 'Construct composite ID'),
    hash_right('material', 'MATNR', 'MARC.MATNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_marc') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_marc_matnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
    )

SELECT * FROM step_marc_matnr_filter
