SELECT
    "MATNR",
    "BWKEY",
    '' AS "BWTAR",
    "BKLAS",
    "VPRSV",
    "STPRS",
    "VERPR",
    "PEINH"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mbew') }})
WHERE "MATNR" IS NOT NULL AND trim("MATNR") != ''
