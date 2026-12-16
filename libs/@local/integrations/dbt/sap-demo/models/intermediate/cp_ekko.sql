{{ config(meta=hash_entity('purchase-order', [
    hash_identity('EBELN', 'EKKO.EBELN', 'Normalize identifier'),
    hash_property('purchase-order-number', 'EBELN', 'EKKO.EBELN', 'Normalize identifier'),
    hash_property('order-date', 'BEDAT', 'EKKO.BEDAT', data_type='date'),
    hash_property('purchasing-document-type', 'BSART', 'EKKO.BSART'),
    hash_property('purchasing-organization', 'EKORG', 'EKKO.EKORG'),
    hash_property('purchasing-group', 'EKGRP', 'EKKO.EKGRP'),
    hash_property('currency-code', 'WAERK', 'EKKO.WAERS'),
])) }}

WITH
    ekpo_keys_ref AS (SELECT * FROM {{ ref('cp_ekpo_keys') }}),

    step_ekko_gate AS (
        SELECT i.* FROM {{ ref('stg_ekko') }} AS i
        WHERE regexp_replace(trim(i."EBELN"), '^0+(.)', '\1') IN (
                SELECT "EBELN" FROM ekpo_keys_ref
            )
    ),

    step_ekko_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("EBELN"), '^0+(.)', '\1') AS "EBELN",
            regexp_replace(trim("LIFNR"), '^0+(.)', '\1') AS "LIFNR"
        ) FROM step_ekko_gate
    ),

    step_ekko_dedup AS (
        SELECT DISTINCT ON ("EBELN") * FROM step_ekko_norm
    )

SELECT * FROM step_ekko_dedup
