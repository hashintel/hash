{{ config(meta=hash_link('located-at', [
    hash_left('material-document', '_sap_id', ['MATDOC.BUDAT', 'MATDOC.MBLNR', 'MATDOC.MJAHR', 'MATDOC.SHKZG', 'MATDOC.ZEILE'], 'Construct composite ID'),
    hash_right('site', '_target_werks', 'T001W.WERKS', 'SQL expression'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    target AS (SELECT * FROM {{ ref('cp_t001w') }}),

    step_matdoc_werks_filter AS (
        SELECT
            src._sap_id,
            target."WERKS" AS _target_werks
        FROM src
        INNER JOIN target ON trim(src."WERKS") = target."WERKS"
    )

SELECT * FROM step_matdoc_werks_filter
