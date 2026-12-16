{{ config(meta=hash_link('has-line-item', [
    hash_left('shipment', 'TKNUM', 'VTTP.TKNUM', 'Normalize identifier'),
    hash_right('shipment-item', '_sap_id', ['VTTP.TKNUM', 'VTTP.TPNUM'], 'Construct composite ID'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_vttp') }}),

    target AS (SELECT * FROM {{ ref('cp_vttk') }}),

    step_vttp_tknum_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."TKNUM" = target."TKNUM"
    )

SELECT * FROM step_vttp_tknum_filter
