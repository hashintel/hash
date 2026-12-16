{{ config(meta=hash_entity('material-valuation', [
    hash_identity('_sap_id', ['MBEW.BWKEY', 'MBEW.MATNR'], 'Construct composite ID'),
    hash_property('valuation-area', 'BWKEY', 'MBEW.BWKEY', 'SQL expression'),
    hash_property('valuation-type', 'BWTAR', [], 'Constant'),
    hash_property('valuation-class', 'BKLAS', 'MBEW.BKLAS'),
    hash_property('price-control-indicator', 'VPRSV', 'MBEW.VPRSV'),
    hash_property('standard-price', 'STPRS', 'MBEW.STPRS', 'SQL expression', currency='_currency'),
    hash_property('moving-average-price', 'VERPR', 'MBEW.VERPR', 'SQL expression', currency='_currency'),
    hash_property('price-unit', 'PEINH', 'MBEW.PEINH', data_type='number'),
])) }}

WITH
    makt_ref AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_mbew_gate AS (
        SELECT i.* FROM {{ ref('stg_mbew') }} AS i
        WHERE regexp_replace(trim(i."MATNR"), '^0+(.)', '\1') IN (
                SELECT "MATNR" FROM makt_ref
            )
    ),

    step_mbew_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
            trim("BWKEY") AS "BWKEY", trim("BWTAR") AS "BWTAR"
        ) FROM step_mbew_gate
    ),

    step_mbew_currency AS (
        SELECT
            i.*,
            'CHF' AS "_currency"
        FROM step_mbew_norm AS i
    ),

    step_mbew_id AS (
        SELECT DISTINCT ON (concat_ws('::', "MATNR", "BWKEY", "BWTAR"))

            concat_ws('::', "MATNR", "BWKEY", "BWTAR")::VARCHAR AS "_sap_id",
            *
        FROM step_mbew_currency
    )

SELECT * FROM step_mbew_id
