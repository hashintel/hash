{{ config(meta=hash_link('consumes', [
    hash_left('material-reservation', '_sap_id', ['RESB.RSNUM', 'RESB.RSPOS'], 'Construct composite ID'),
    hash_right('material', 'MATNR', 'RESB.MATNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_resb') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_resb_matnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
    )

SELECT * FROM step_resb_matnr_filter
