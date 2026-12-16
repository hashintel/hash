SELECT DISTINCT regexp_replace(trim("AUFNR"), '^0+(.)', '\1') AS "AUFNR"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'afko') }})
WHERE "AUFNR" IS NOT NULL AND trim("AUFNR") != ''
    AND trim("WERKS") = '1000'
