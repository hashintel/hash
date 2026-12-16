{{ config(meta=hash_entity('production-order-item', [
    hash_identity('_sap_id', 'AFKO.AUFNR', 'Construct composite ID'),
    hash_property('production-quantity', 'PSMNG', 'AFKO.GAMNG', 'SQL expression', quantity='MEINS'),
    hash_property('goods-receipt-quantity', 'WEMNG', 'AFKO.IGMNG', 'SQL expression', quantity='MEINS'),
])) }}

WITH
    afko_ref AS (SELECT * FROM {{ ref('cp_afko') }}),

    step_afpo_gate AS (
        SELECT i.* FROM {{ ref('stg_afpo') }} AS i
        WHERE regexp_replace(trim(i."AUFNR"), '^0+(.)', '\1') IN (
                SELECT "AUFNR" FROM afko_ref
            )
    ),

    step_afpo_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("AUFNR"), '^0+(.)', '\1') AS "AUFNR",
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR"
        ) FROM step_afpo_gate
    ),

    step_afpo_id AS (
        SELECT DISTINCT ON (concat_ws('::', "AUFNR", "POSNR"))

            concat_ws('::', "AUFNR", "POSNR")::VARCHAR AS "_sap_id",
            *
        FROM step_afpo_norm
    )

SELECT * FROM step_afpo_id
