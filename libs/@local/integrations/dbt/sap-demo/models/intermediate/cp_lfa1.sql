{{ config(meta=hash_entity('vendor', [
    hash_identity('LIFNR', 'LFA1.LIFNR', 'Normalize identifier'),
    hash_property('vendor-number', 'LIFNR', 'LFA1.LIFNR', 'Normalize identifier'),
    hash_property('https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1', 'NAME1', 'LFA1.NAME1'),
])) }}

WITH
    ekko_ref AS (SELECT * FROM {{ ref('cp_ekko') }}),

    step_lfa1_gate AS (
        SELECT i.* FROM {{ ref('stg_lfa1') }} AS i
        WHERE regexp_replace(trim(i."LIFNR"), '^0+(.)', '\1') IN (
                SELECT regexp_replace(trim("LIFNR"), '^0+(.)', '\1') FROM ekko_ref
            )
    ),

    step_lfa1_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("LIFNR"), '^0+(.)', '\1') AS "LIFNR"
        ) FROM step_lfa1_gate
    ),

    step_lfa1_dedup AS (
        SELECT DISTINCT ON ("LIFNR") * FROM step_lfa1_norm
    )

SELECT * FROM step_lfa1_dedup
