SELECT DISTINCT
    "STLTY",
    "STLNR",
    "STLAL",
    cast(NULL AS VARCHAR) AS "LKENZ",
    "BMENG",
    "BMEIN"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'stko') }})
WHERE "STLNR" IS NOT NULL AND trim("STLNR") != ''
