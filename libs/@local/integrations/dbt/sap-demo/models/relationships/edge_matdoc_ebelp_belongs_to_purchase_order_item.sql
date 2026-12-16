{{ config(meta=hash_link('posted-against', [
    hash_left('material-document', '_sap_id', ['MATDOC.BUDAT', 'MATDOC.MBLNR', 'MATDOC.MJAHR', 'MATDOC.SHKZG', 'MATDOC.ZEILE'], 'Construct composite ID'),
    hash_right('purchase-order-item', '_target_id', ['EKPO.EBELN', 'EKPO.EBELP'], 'Construct composite ID'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    target AS (SELECT * FROM {{ ref('cp_ekpo') }}),

    step_matdoc_ebelp_filter AS (
        SELECT
            src._sap_id,
            target._sap_id AS _target_id
        FROM src
        INNER JOIN target ON src."EBELN" = target."EBELN" AND src."EBELP" = target."EBELP"
    )

SELECT * FROM step_matdoc_ebelp_filter
