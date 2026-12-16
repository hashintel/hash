{{ config(meta=hash_link('has-material', [
    hash_left('bill-of-materials-item', '_sap_id', ['STPO.STLKN', 'STPO.STLNR', 'STPO.STLTY'], 'Construct composite ID'),
    hash_right('material', 'IDNRK', 'STPO.IDNRK', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_stpo') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_stpo_idnrk_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."IDNRK" = target."MATNR"
    )

SELECT * FROM step_stpo_idnrk_filter
