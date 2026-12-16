{{ config(meta=hash_entity('shipment-item', [
    hash_identity('_sap_id', ['VTTP.TKNUM', 'VTTP.TPNUM'], 'Construct composite ID'),
    hash_property('shipment-item-number', 'TPNUM', 'VTTP.TPNUM'),
    hash_property('delivery-number', 'VBELN', 'VTTP.VBELN', 'Normalize identifier'),
])) }}

WITH
    likp_ref AS (SELECT * FROM {{ ref('cp_likp') }}),

    step_vttp_gate AS (
        SELECT i.*
        FROM {{ ref('stg_vttp') }} AS i
        WHERE regexp_replace(trim(i."VBELN"), '^0+(.)', '\1') IN (SELECT "VBELN" FROM likp_ref)
    ),

    step_vttp_id AS (
        SELECT DISTINCT ON (concat_ws('::', "TKNUM", "TPNUM"))

            concat_ws('::', "TKNUM", "TPNUM")::VARCHAR AS "_sap_id",
            *
        FROM step_vttp_gate
    )

SELECT * FROM step_vttp_id
