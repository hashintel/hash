{{ config(meta=hash_link('fulfills', [
    hash_left('delivery-item', '_sap_id', ['LIPS.POSNR', 'LIPS.VBELN'], 'Construct composite ID'),
    hash_right('sales-order-item', '_target_id', ['VBAP.POSNR', 'VBAP.VBELN'], 'Construct composite ID'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_lips') }}),

    target AS (SELECT * FROM {{ ref('cp_vbap') }}),

    step_lips_vgpos_filter AS (
        SELECT
            src._sap_id,
            target._sap_id AS _target_id
        FROM src
        INNER JOIN target ON src."VGBEL" = target."VBELN" AND src."VGPOS" = target."POSNR"
    )

SELECT * FROM step_lips_vgpos_filter
