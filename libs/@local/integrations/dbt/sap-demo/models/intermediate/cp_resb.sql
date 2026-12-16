{{ config(meta=hash_entity('material-reservation', [
    hash_identity('_sap_id', ['RESB.RSNUM', 'RESB.RSPOS'], 'Construct composite ID'),
    hash_property('requirement-quantity', 'BDMNG', 'RESB.BDMNG', 'SQL expression', quantity='MEINS'),
    hash_property('withdrawn-quantity', 'ENMNG', 'RESB.ENMNG', 'SQL expression', quantity='MEINS'),
    hash_property('stock-direction', 'MVT_DIRECTION', [], 'Constant', data_type='stock-direction'),
])) }}

WITH
    afko_ref AS (SELECT * FROM {{ ref('cp_afko') }}),

    step_resb_gate AS (
        SELECT i.* FROM {{ ref('stg_resb') }} AS i
        WHERE regexp_replace(trim(i."AUFNR"), '^0+(.)', '\1') IN (
                SELECT "AUFNR" FROM afko_ref
            )
    ),

    step_resb_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
            regexp_replace(trim("AUFNR"), '^0+(.)', '\1') AS "AUFNR"
        ) FROM step_resb_gate
    ),

    step_resb_id AS (
        SELECT DISTINCT ON (concat_ws('::', "RSNUM", "RSPOS"))

            concat_ws('::', "RSNUM", "RSPOS")::VARCHAR AS "_sap_id",
            *
        FROM step_resb_norm
    )

SELECT * FROM step_resb_id
