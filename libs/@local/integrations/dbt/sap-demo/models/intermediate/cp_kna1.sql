{{ config(meta=hash_entity('customer', [
    hash_identity('KUNNR', 'KNA1.KUNNR', 'Normalize identifier'),
    hash_property('https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1', 'NAME1', 'KNA1.NAME1'),
    hash_property('customer-number', 'KUNNR', 'KNA1.KUNNR', 'Normalize identifier'),
    hash_property('city', 'ORT01', 'KNA1.ORT01'),
    hash_property('postal-code', 'PSTLZ', 'KNA1.PSTLZ'),
    hash_property('country', 'LAND1', 'KNA1.LAND1'),
    hash_property('street-address', 'STRAS', [], 'Unavailable in mock'),
    hash_property('region', 'REGIO', [], 'Unavailable in mock'),
    hash_property('industry', 'BRSCH', [], 'Unavailable in mock'),
])) }}

WITH
    vbak_ref AS (SELECT * FROM {{ ref('cp_vbak') }}),

    likp_ref AS (SELECT * FROM {{ ref('cp_likp') }}),

    step_kna1_gate AS (
        SELECT i.* FROM {{ ref('stg_kna1') }} AS i
        WHERE regexp_replace(trim(i."KUNNR"), '^0+(.)', '\1') IN (
                SELECT "KUNNR" FROM vbak_ref
                UNION
                SELECT "KUNNR" FROM likp_ref
            )
    ),

    step_kna1_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("KUNNR"), '^0+(.)', '\1') AS "KUNNR"
        ) FROM step_kna1_gate
    ),

    step_kna1_dedup AS (
        SELECT DISTINCT ON ("KUNNR") * FROM step_kna1_norm
    )

SELECT * FROM step_kna1_dedup
