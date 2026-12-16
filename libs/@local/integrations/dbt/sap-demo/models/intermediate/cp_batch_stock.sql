WITH
    batch_ref AS (SELECT * FROM {{ ref('cp_batch') }}),

    site_ref AS (SELECT * FROM {{ ref('cp_t001w') }}),

    step_mchb_gate AS (
        SELECT i.* FROM {{ ref('stg_mchb') }} AS i
        WHERE trim(i."CHARG") IN (SELECT "_sap_id" FROM batch_ref)
            AND trim(i."WERKS") IN (SELECT "WERKS" FROM site_ref)
    )

SELECT * FROM step_mchb_gate
