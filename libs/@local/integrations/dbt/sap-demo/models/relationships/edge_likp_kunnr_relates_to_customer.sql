{{ config(meta=hash_link('has-customer', [
    hash_left('delivery', 'VBELN', 'LIKP.VBELN', 'Normalize identifier'),
    hash_right('customer', 'KUNNR', 'LIKP.KUNNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_likp') }}),

    target AS (SELECT * FROM {{ ref('cp_kna1') }}),

    step_likp_kunnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."KUNNR" = target."KUNNR"
    )

SELECT * FROM step_likp_kunnr_filter
