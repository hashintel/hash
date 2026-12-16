{{ config(meta=hash_link('fulfills', [
    hash_left('material-reservation', '_sap_id', ['RESB.RSNUM', 'RESB.RSPOS'], 'Construct composite ID'),
    hash_right('production-order', 'AUFNR', 'RESB.RSNUM', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_resb') }}),

    target AS (SELECT * FROM {{ ref('cp_afko') }}),

    step_resb_aufnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."AUFNR" = target."AUFNR"
    )

SELECT * FROM step_resb_aufnr_filter
