{{ config(meta=hash_link('stored-at', [
    hash_left('batch', '_src_charg', 'MCHA.CHARG', 'SQL expression'),
    hash_right('site', '_target_werks', 'T001W.WERKS', 'SQL expression'),
    hash_property('stock-quantity', 'CLABS', ['MARA.MEINS', 'MCHA.CLABS'], 'Sum by batch and site', quantity='MEINS'),
    hash_property('quality-inspection-stock', 'CINSM', ['MARA.MEINS', 'MCHA.CINSM'], 'Sum by batch and site', quantity='MEINS'),
    hash_property('restricted-use-stock', 'CEINM', ['MARA.MEINS', 'MCHA.CEINM'], 'Sum by batch and site', quantity='MEINS'),
    hash_property('blocked-stock', 'CSPEM', ['MARA.MEINS', 'MCHA.CSPEM'], 'Sum by batch and site', quantity='MEINS'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_batch_stock') }}),

    target AS (SELECT * FROM {{ ref('cp_t001w') }}),

    step_mcha_stored_at_filter AS (
        SELECT
            src."CHARG" AS _src_charg,
            target."WERKS" AS _target_werks,
            sum(src."CLABS") AS "CLABS",
            sum(src."CINSM") AS "CINSM",
            sum(src."CEINM") AS "CEINM",
            sum(src."CSPEM") AS "CSPEM",
            any_value(src."MEINS") AS "MEINS"
        FROM src INNER JOIN target ON trim(src."WERKS") = target."WERKS"
        GROUP BY src."CHARG", target."WERKS"
    )

SELECT * FROM step_mcha_stored_at_filter
