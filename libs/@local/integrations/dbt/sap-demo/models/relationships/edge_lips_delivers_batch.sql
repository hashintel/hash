{{ config(meta=hash_link('delivers', [
    hash_left('delivery-item', '_sap_id', ['LIPS.POSNR', 'LIPS.VBELN'], 'Construct composite ID'),
    hash_right('batch', '_target_id', 'MCHA.CHARG', 'SQL expression'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_lips') }}),

    target AS (SELECT * FROM {{ ref('cp_batch') }}),

    step_lips_delivers_batch_filter AS (
        SELECT
            src._sap_id,
            target."_sap_id" AS _target_id
        FROM src
        INNER JOIN target ON trim(src."CHARG") = target."_sap_id"
        WHERE trim(src."CHARG") != ''
    )

SELECT * FROM step_lips_delivers_batch_filter
