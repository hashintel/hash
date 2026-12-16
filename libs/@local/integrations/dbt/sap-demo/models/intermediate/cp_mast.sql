WITH
    step_mast_norm AS (
        SELECT * REPLACE (
            regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
            regexp_replace(trim("STLNR"), '^0+(.)', '\1') AS "STLNR"
        ) FROM {{ ref('stg_mast') }}
    ),

    step_mast_id AS (
        SELECT DISTINCT ON (concat_ws('::', "MATNR", "WERKS", "STLAN"))

            concat_ws('::', "MATNR", "WERKS", "STLAN")::VARCHAR AS "_sap_id",
            *
        FROM step_mast_norm
    )

SELECT * FROM step_mast_id
