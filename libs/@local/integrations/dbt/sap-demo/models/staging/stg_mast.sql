SELECT DISTINCT
    "MATNR",
    "WERKS",
    "STLAN",
    "STLNR",
    "STLAL"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mast') }})
WHERE "MATNR" IS NOT NULL AND trim("MATNR") != ''
    AND trim("WERKS") = '1000'
