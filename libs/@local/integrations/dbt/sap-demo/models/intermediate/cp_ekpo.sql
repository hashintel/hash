{{ config(meta=hash_entity('purchase-order-item', [
    hash_identity('_sap_id', ['EKPO.EBELN', 'EKPO.EBELP'], 'Construct composite ID'),
    hash_property('item-number', 'EBELP', 'EKPO.EBELP', 'Normalize identifier'),
    hash_property('order-quantity', 'MENGE', ['EKPO.MEINS', 'EKPO.MENGE'], quantity='MEINS'),
    hash_property('unit-of-measure', 'MEINS', 'EKPO.MEINS'),
])) }}

WITH
    ekko_ref AS (SELECT * FROM {{ ref('cp_ekko') }}),

    step_ekpo_gate AS (
        SELECT i.* FROM {{ ref('stg_ekpo') }} AS i
        WHERE regexp_replace(trim(i."EBELN"), '^0+(.)', '\1') IN (
                SELECT "EBELN" FROM ekko_ref
            )
    ),

    step_ekpo_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("EBELN"), '^0+(.)', '\1') AS "EBELN",
            regexp_replace(trim("EBELP"), '^0+(.)', '\1') AS "EBELP",
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR"
        ) FROM step_ekpo_gate
    ),

    step_ekpo_id AS (
        SELECT DISTINCT ON (concat_ws('::', "EBELN", "EBELP"))

            concat_ws('::', "EBELN", "EBELP")::VARCHAR AS "_sap_id",
            *
        FROM step_ekpo_norm
    )

SELECT * FROM step_ekpo_id
