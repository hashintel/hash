{{ config(meta=hash_link('has-line-item', [
    hash_left('sales-order', 'VBELN', 'VBAP.VBELN', 'Normalize identifier'),
    hash_right('sales-order-item', '_sap_id', ['VBAP.POSNR', 'VBAP.VBELN'], 'Construct composite ID'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_vbap') }}),

    target AS (SELECT * FROM {{ ref('cp_vbak') }}),

    step_vbap_vbeln_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."VBELN" = target."VBELN"
    )

SELECT * FROM step_vbap_vbeln_filter
