{{ config(meta=hash_entity('production-order', [
    hash_identity('AUFNR', 'AFKO.AUFNR', 'Normalize identifier'),
    hash_property('production-order-number', 'AUFNR', 'AFKO.AUFNR', 'Normalize identifier'),
    hash_property('scheduled-start-date', 'GSTRS', 'AFKO.GSTRP', data_type='date'),
    hash_property('scheduled-finish-date', 'FTRMP', [], 'Unavailable in mock', data_type='date'),
    hash_property('actual-start-date', 'GSTRI', [], 'Unavailable in mock', data_type='date'),
    hash_property('actual-finish-date', 'GETRI', [], 'Unavailable in mock', data_type='date'),
    hash_property('alternative-bom', 'STLAL', [], 'Unavailable in mock'),
])) }}

WITH
    afpo_keys_ref AS (SELECT * FROM {{ ref('cp_afpo_keys') }}),

    step_afko_gate AS (
        SELECT i.* FROM {{ ref('stg_afko') }} AS i
        WHERE regexp_replace(trim(i."AUFNR"), '^0+(.)', '\1') IN (
                SELECT "AUFNR" FROM afpo_keys_ref
            )
    ),

    step_afko_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("AUFNR"), '^0+(.)', '\1') AS "AUFNR"
        ) FROM step_afko_gate
    ),

    step_afko_dedup AS (
        SELECT DISTINCT ON ("AUFNR") * FROM step_afko_norm
    )

SELECT * FROM step_afko_dedup
