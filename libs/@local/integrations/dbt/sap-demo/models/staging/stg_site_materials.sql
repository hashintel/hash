SELECT DISTINCT regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'marc') }})
WHERE "MATNR" IS NOT NULL AND trim("MATNR") != ''
    AND trim("WERKS") = '1000'
