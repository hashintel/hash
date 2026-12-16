SELECT DISTINCT regexp_replace(trim("EBELN"), '^0+(.)', '\1') AS "EBELN"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'ekpo') }})
WHERE "EBELN" IS NOT NULL AND trim("EBELN") != ''
    AND coalesce(trim("LOEKZ"), '') != 'L'
    AND trim("WERKS") = '1000'
