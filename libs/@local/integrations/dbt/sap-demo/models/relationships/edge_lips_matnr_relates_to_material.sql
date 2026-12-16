{{ config(meta=hash_link('has-material', [
    hash_left('delivery-item', '_sap_id', ['LIPS.POSNR', 'LIPS.VBELN'], 'Construct composite ID'),
    hash_right('material', 'MATNR', 'LIPS.MATNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_lips') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_lips_matnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
    )

SELECT * FROM step_lips_matnr_filter
