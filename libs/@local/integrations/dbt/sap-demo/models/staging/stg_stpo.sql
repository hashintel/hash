SELECT
    "STLTY",
    "STLNR",
    "STLKN",
    "IDNRK",
    "STLKN" AS "POSNR",
    "MENGE",
    "MEINS",
    cast(NULL AS VARCHAR) AS "AUSCH",
    "STLAL",
    cast(NULL AS VARCHAR) AS "POSTP",
    cast(NULL AS VARCHAR) AS "FMENG"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'stpo') }})
WHERE "STLNR" IS NOT NULL AND trim("STLNR") != ''
