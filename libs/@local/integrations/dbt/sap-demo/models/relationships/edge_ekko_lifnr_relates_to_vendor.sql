{{ config(meta=hash_link('has-vendor', [
    hash_left('purchase-order', 'EBELN', 'EKKO.EBELN', 'Normalize identifier'),
    hash_right('vendor', 'LIFNR', 'EKKO.LIFNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_ekko') }}),

    target AS (SELECT * FROM {{ ref('cp_lfa1') }}),

    step_ekko_lifnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."LIFNR" = target."LIFNR"
    )

SELECT * FROM step_ekko_lifnr_filter
