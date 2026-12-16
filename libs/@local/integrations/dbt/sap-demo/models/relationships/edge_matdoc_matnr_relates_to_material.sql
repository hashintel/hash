{{ config(meta=hash_link('moves', [
    hash_left('material-document', '_sap_id', ['MATDOC.BUDAT', 'MATDOC.MBLNR', 'MATDOC.MJAHR', 'MATDOC.SHKZG', 'MATDOC.ZEILE'], 'Construct composite ID'),
    hash_right('material', 'MATNR', 'MATDOC.MATNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_matdoc_matnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
    )

SELECT * FROM step_matdoc_matnr_filter
