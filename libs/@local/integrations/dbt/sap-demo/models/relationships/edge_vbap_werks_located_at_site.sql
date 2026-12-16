{{ config(meta=hash_link('located-at', [
    hash_left('sales-order-item', '_sap_id', ['VBAP.POSNR', 'VBAP.VBELN'], 'Construct composite ID'),
    hash_right('site', '_target_werks', 'T001W.WERKS', 'SQL expression'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_vbap') }}),

    target AS (SELECT * FROM {{ ref('cp_t001w') }}),

    step_vbap_werks_filter AS (
        SELECT
            src._sap_id,
            target."WERKS" AS _target_werks
        FROM src
        INNER JOIN target ON trim(src."WERKS") = target."WERKS"
    )

SELECT * FROM step_vbap_werks_filter
