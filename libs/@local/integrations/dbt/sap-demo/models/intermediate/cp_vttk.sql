{{ config(meta=hash_entity('shipment', [
    hash_identity('TKNUM', 'VTTK.TKNUM', 'Normalize identifier'),
    hash_property('shipment-number', 'TKNUM', 'VTTK.TKNUM', 'Normalize identifier'),
    hash_property('route', 'ROUTE', 'VTTK.ROUTE'),
    hash_property('actual-departure-date', 'DATBG', 'VTTK.DTTRG', data_type='date'),
    hash_property('actual-shipment-completion-date', 'DTABF', 'VTTK.DTDIS', data_type='date'),
    hash_property('actual-shipment-end-date', 'DATEN', [], 'Unavailable in mock', data_type='date'),
    hash_property('planned-shipment-end-date', 'DPTEN', [], 'Unavailable in mock', data_type='date'),
])) }}

WITH
    vttp_ref AS (SELECT * FROM {{ ref('cp_vttp') }}),

    step_vttk_gate AS (
        SELECT i.* FROM {{ ref('stg_vttk') }} AS i
        WHERE regexp_replace(trim(i."TKNUM"), '^0+(.)', '\1') IN (
                SELECT regexp_replace(trim("TKNUM"), '^0+(.)', '\1') FROM vttp_ref
            )
    ),

    step_vttk_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("TKNUM"), '^0+(.)', '\1') AS "TKNUM"
        ) FROM step_vttk_gate
    ),

    step_vttk_dedup AS (
        SELECT DISTINCT ON ("TKNUM") * FROM step_vttk_norm
    )

SELECT * FROM step_vttk_dedup
