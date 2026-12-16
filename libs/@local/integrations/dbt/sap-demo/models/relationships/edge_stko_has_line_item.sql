{{ config(meta=hash_link('has-line-item', [
    hash_left('bill-of-materials', '_bom_id', ['STKO.STLAL', 'STKO.STLNR'], 'Construct composite ID'),
    hash_right('bill-of-materials-item', '_item_id', ['STPO.STLKN', 'STPO.STLNR', 'STPO.STLTY'], 'Construct composite ID'),
])) }}

WITH
    bom AS (SELECT * FROM {{ ref('cp_stko') }}),

    item AS (SELECT * FROM {{ ref('cp_stpo') }}),

    step_stko_has_line_item_join AS (
        SELECT
            bom."_sap_id" AS _bom_id,
            item."_sap_id" AS _item_id
        FROM bom
        INNER JOIN item ON bom."STLTY" = item."STLTY" AND bom."STLNR" = item."STLNR"
    )

SELECT * FROM step_stko_has_line_item_join
