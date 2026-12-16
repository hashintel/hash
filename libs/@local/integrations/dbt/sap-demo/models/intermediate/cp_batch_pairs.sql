WITH
    matdoc_ref AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    lips_ref AS (SELECT * FROM {{ ref('cp_lips') }}),

    step_mcha_gate AS (
        SELECT i.*
        FROM {{ ref('stg_mcha') }} AS i
        WHERE concat_ws('::', regexp_replace(trim(i."MATNR"), '^0+(.)', '\1'), trim(i."CHARG")) IN (
                SELECT concat_ws('::', "MATNR", trim("CHARG")) FROM matdoc_ref
                WHERE trim("CHARG") != ''
                UNION
                SELECT concat_ws('::', "MATNR", trim("CHARG")) FROM lips_ref
                WHERE trim("CHARG") != ''
            )
    )

SELECT * FROM step_mcha_gate
