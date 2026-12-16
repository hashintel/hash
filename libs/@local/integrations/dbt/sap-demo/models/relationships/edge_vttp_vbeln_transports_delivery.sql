{{ config(meta=hash_link('transports', [
    hash_left('shipment-item', '_sap_id', ['VTTP.TKNUM', 'VTTP.TPNUM'], 'Construct composite ID'),
    hash_right('delivery', '_target_vbeln', 'LIKP.VBELN', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_vttp') }}),

    target AS (SELECT * FROM {{ ref('cp_likp') }}),

    step_vttp_vbeln_filter AS (
        SELECT
            src._sap_id,
            target."VBELN" AS _target_vbeln
        FROM src INNER JOIN target ON src."VBELN" = target."VBELN"
    )

SELECT * FROM step_vttp_vbeln_filter
