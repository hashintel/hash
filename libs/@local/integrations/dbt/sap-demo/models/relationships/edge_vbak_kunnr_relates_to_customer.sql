{{ config(meta=hash_link('has-customer', [
    hash_left('sales-order', 'VBELN', 'VBAK.VBELN', 'Normalize identifier'),
    hash_right('customer', 'KUNNR', 'VBAK.KUNNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_vbak') }}),

    target AS (SELECT * FROM {{ ref('cp_kna1') }}),

    step_vbak_kunnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."KUNNR" = target."KUNNR"
    )

SELECT * FROM step_vbak_kunnr_filter
