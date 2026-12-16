{{ config(meta=hash_link('yields', [
    hash_left('production-order', 'AUFNR', 'MATDOC.AUFNR', 'Normalize identifier'),
    hash_right('batch', '_target_id', 'MCHA.CHARG', 'SQL expression'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    target AS (SELECT * FROM {{ ref('cp_batch') }}),

    prod AS (SELECT * FROM {{ ref('cp_afko') }}),

    step_afko_yields_batch_filter AS (
        SELECT DISTINCT
            src."AUFNR",
            target."_sap_id" AS _target_id
        FROM src
        INNER JOIN target ON trim(src."CHARG") = target."_sap_id"
        INNER JOIN prod ON src."AUFNR" = prod."AUFNR"
        WHERE trim(src."BWART") = '101' AND trim(src."AUFNR") != '' AND trim(src."CHARG") != ''
    )

SELECT * FROM step_afko_yields_batch_filter
