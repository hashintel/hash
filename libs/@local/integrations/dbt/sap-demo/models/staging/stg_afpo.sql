SELECT
    "AUFNR",
    '0001' AS "POSNR",
    "PLNBEZ" AS "MATNR",
    "WERKS" AS "DWERK",
    "GAMNG" AS "PSMNG",
    "IGMNG" AS "WEMNG",
    'PC' AS "MEINS"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'afko') }})
WHERE "AUFNR" IS NOT NULL AND trim("AUFNR") != ''
    AND trim("WERKS") = '1000'
