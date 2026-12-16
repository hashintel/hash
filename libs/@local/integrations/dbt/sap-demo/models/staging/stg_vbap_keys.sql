SELECT DISTINCT regexp_replace(trim("VBELN"), '^0+(.)', '\1') AS "VBELN"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'vbap') }})
WHERE "VBELN" IS NOT NULL AND trim("VBELN") != ''
    AND trim("WERKS") IN ('1000', '2000', '3000', '4000', '5000')
    AND regexp_replace(trim("MATNR"), '^0+(.)', '\1') IN (
        SELECT DISTINCT regexp_replace(trim("MATNR"), '^0+(.)', '\1')
        FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'marc') }})
        WHERE trim("WERKS") = '1000'
    )
