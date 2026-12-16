{{ config(meta=hash_link('has-material', [
    hash_left('sales-order-item', '_sap_id', ['VBAP.POSNR', 'VBAP.VBELN'], 'Construct composite ID'),
    hash_right('material', 'MATNR', 'VBAP.MATNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_vbap') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_vbap_matnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
    )

SELECT * FROM step_vbap_matnr_filter
