{{ config(meta=hash_entity('site-material-data', [
    hash_identity('_sap_id', ['MARC.MATNR', 'MARC.WERKS'], 'Construct composite ID'),
    hash_property('planned-delivery-time', 'PLIFZ', [], 'Unavailable in mock', data_type='number'),
    hash_property('goods-receipt-processing-time', 'WEBAZ', [], 'Unavailable in mock', data_type='number'),
    hash_property('in-house-production-time', 'DZEIT', [], 'Unavailable in mock', data_type='number'),
    hash_property('planning-method', 'DISMM', [], 'Unavailable in mock'),
    hash_property('procurement-type', 'BESKZ', 'MARC.BESKZ'),
    hash_property('mrp-controller', 'DISPO', 'MARC.DISPO'),
    hash_property('lot-size-procedure', 'DISLS', [], 'Unavailable in mock'),
    hash_property('status', 'MMSTA', [], 'Unavailable in mock'),
    hash_property('safety-stock', 'EISBE', ['MARA.MEINS', 'MARC.EISBE'], 'SQL expression', quantity='MEINS'),
    hash_property('minimum-lot-size', 'BSTMI', ['MARA.MEINS', 'MARC.BSTMI'], 'SQL expression', quantity='MEINS'),
    hash_property('maximum-lot-size', 'BSTMA', ['MARA.MEINS', 'MARC.BSTMA'], 'SQL expression', quantity='MEINS'),
    hash_property('fixed-lot-size', 'BSTFE', ['MARA.MEINS', 'MARC.BSTFE'], 'SQL expression', quantity='MEINS'),
    hash_property('rounding-value', 'BSTRF', ['MARA.MEINS', 'MARC.BSTRF'], 'SQL expression', quantity='MEINS'),
])) }}

WITH
    step_marc_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR"
        ) FROM {{ ref('stg_marc') }}
    ),

    step_marc_id AS (
        SELECT DISTINCT ON (concat_ws('::', "MATNR", "WERKS"))

            concat_ws('::', "MATNR", "WERKS")::VARCHAR AS "_sap_id",
            *
        FROM step_marc_norm
    )

SELECT * FROM step_marc_id
