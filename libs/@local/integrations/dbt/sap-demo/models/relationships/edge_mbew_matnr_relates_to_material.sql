{{ config(meta=hash_link('has-material', [
    hash_left('material-valuation', '_sap_id', ['MBEW.BWKEY', 'MBEW.MATNR'], 'Construct composite ID'),
    hash_right('material', 'MATNR', 'MBEW.MATNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_mbew') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_mbew_matnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
    )

SELECT * FROM step_mbew_matnr_filter
