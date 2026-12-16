{{ config(meta=hash_entity('sales-order-item', [
    hash_identity('_sap_id', ['VBAP.POSNR', 'VBAP.VBELN'], 'Construct composite ID'),
    hash_property('item-number', 'POSNR', 'VBAP.POSNR', 'Normalize identifier'),
    hash_property('line-item-category', 'PSTYV', [], 'Unavailable in mock'),
    hash_property('rejection-reason', 'ABGRU', [], 'Unavailable in mock'),
    hash_property('order-quantity', 'KWMENG', ['VBAP.KWMENG', 'VBAP.MEINS'], quantity='VRKME'),
    hash_property('net-value', 'NETWR', ['VBAP.NETWR', 'VBAP.WAERK'], currency='WAERS'),
])) }}

WITH
    vbak_ref AS (SELECT * FROM {{ ref('cp_vbak') }}),

    mat_ref AS (SELECT * FROM {{ ref('cp_site_materials') }}),

    step_vbap_gate AS (
        SELECT i.* FROM {{ ref('stg_vbap') }} AS i
        WHERE regexp_replace(trim(i."VBELN"), '^0+(.)', '\1') IN (
                SELECT "VBELN" FROM vbak_ref
            ) AND regexp_replace(trim(i."MATNR"), '^0+(.)', '\1') IN (SELECT "MATNR" FROM mat_ref)
    ),

    step_vbap_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("VBELN"), '^0+(.)', '\1') AS "VBELN",
            regexp_replace(trim("POSNR"), '^0+(.)', '\1') AS "POSNR",
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR"
        ) FROM step_vbap_gate
    ),

    step_vbap_id AS (
        SELECT DISTINCT ON (concat_ws('::', "VBELN", "POSNR"))

            concat_ws('::', "VBELN", "POSNR")::VARCHAR AS "_sap_id",
            *
        FROM step_vbap_norm
    )

SELECT * FROM step_vbap_id
