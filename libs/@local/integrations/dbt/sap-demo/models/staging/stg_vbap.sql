SELECT
    "NETWR",
    "WAERK" AS "WAERS",
    "VBELN",
    "POSNR",
    "MATNR",
    "WERKS",
    cast(NULL AS VARCHAR) AS "PSTYV",
    cast(NULL AS VARCHAR) AS "ABGRU",
    "KWMENG",
    "MEINS" AS "VRKME"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'vbap') }})
WHERE "VBELN" IS NOT NULL AND trim("VBELN") != ''
    AND trim("WERKS") IN ('1000', '2000', '3000', '4000', '5000')
