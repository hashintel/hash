{{ config(meta=hash_link('has-line-item', [
    hash_left('delivery', 'VBELN', 'LIPS.VBELN', 'Normalize identifier'),
    hash_right('delivery-item', '_sap_id', ['LIPS.POSNR', 'LIPS.VBELN'], 'Construct composite ID'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_lips') }}),

    target AS (SELECT * FROM {{ ref('cp_likp') }}),

    step_lips_vbeln_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."VBELN" = target."VBELN"
    )

SELECT * FROM step_lips_vbeln_filter
