SELECT
    trim("WERKS") AS "WERKS",
    trim("NAME1") AS "NAME1",
    trim("STRAS") AS "STRAS",
    trim("ORT01") AS "ORT01",
    trim("REGIO") AS "REGIO",
    trim("PSTLZ") AS "PSTLZ",
    trim("LAND1") AS "LAND1"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 't001w') }})
WHERE "WERKS" IS NOT NULL AND trim("WERKS") != ''
