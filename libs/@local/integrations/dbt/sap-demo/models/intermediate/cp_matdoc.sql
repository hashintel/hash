{{ config(meta=hash_entity('material-document', [
    hash_identity('_sap_id', ['MATDOC.BUDAT', 'MATDOC.MBLNR', 'MATDOC.MJAHR', 'MATDOC.SHKZG', 'MATDOC.ZEILE'], 'Construct composite ID'),
    hash_property('material-document-number', 'MBLNR', 'MATDOC.MBLNR', 'Normalize identifier'),
    hash_property('material-document-item-number', 'ZEILE', 'MATDOC.ZEILE'),
    hash_property('fiscal-year', 'MJAHR', 'MATDOC.MJAHR', data_type='calendar-year'),
    hash_property('posting-date', 'BUDAT', 'MATDOC.BUDAT', data_type='date'),
    hash_property('movement-type', 'BWART', 'MATDOC.BWART'),
    hash_property('movement-category', 'MVT_CATEGORY', ['MATDOC.BWART', 'MATDOC.SHKZG'], 'SQL expression', data_type='movement-category'),
    hash_property('stock-direction', 'MVT_DIRECTION', 'MATDOC.SHKZG', 'SQL expression', data_type='stock-direction'),
    hash_property('batch-number', 'CHARG', 'MATDOC.CHARG'),
    hash_property('movement-quantity', 'MENGE', ['MATDOC.MEINS', 'MATDOC.MENGE'], 'SQL expression', quantity='MEINS'),
    hash_property('storage-location', 'LGORT', 'MATDOC.LGORT'),
    hash_property('customer-number', 'KUNNR', 'MATDOC.KUNNR'),
    hash_property('vendor-number', 'LIFNR', [], 'Unavailable in mock'),
    hash_property('reference-document-number', 'SMBLN', 'MATDOC.XBLNR'),
    hash_property('purchase-order-number', 'EBELN', [], 'Unavailable in mock'),
    hash_property('purchase-order-item-number', 'EBELP', [], 'Unavailable in mock'),
    hash_property('production-order-number', 'AUFNR', 'MATDOC.AUFNR', 'Normalize identifier'),
])) }}

WITH
    mat_ref AS (SELECT * FROM {{ ref('cp_site_materials') }}),

    step_matdoc_gate AS (
        SELECT i.*
        FROM {{ ref('stg_matdoc') }} AS i
        WHERE regexp_replace(trim(i."MATNR"), '^0+(.)', '\1') IN (SELECT "MATNR" FROM mat_ref)
    ),

    step_matdoc_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("MBLNR"), '^0+(.)', '\1') AS "MBLNR",
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
            regexp_replace(trim("EBELN"), '^0+(.)', '\1') AS "EBELN",
            regexp_replace(trim("EBELP"), '^0+(.)', '\1') AS "EBELP",
            regexp_replace(trim("AUFNR"), '^0+(.)', '\1') AS "AUFNR"
        ) FROM step_matdoc_gate
    ),

    step_matdoc_id AS (
        SELECT DISTINCT ON (concat_ws('::', "MBLNR", "MJAHR", "BUDAT", "ZEILE", "SHKZG"))

            concat_ws('::', "MBLNR", "MJAHR", "BUDAT", "ZEILE", "SHKZG")::VARCHAR AS "_sap_id",
            *
        FROM step_matdoc_norm
    )

SELECT * FROM step_matdoc_id
