SELECT
    "RSNUM",
    "RSPOS",
    "MATNR",
    "WERKS",
    "BDMNG",
    'PC' AS "MEINS",
    'H' AS "SHKZG",
    'Decrease' AS "MVT_DIRECTION",
    "ENMNG",
    "RSNUM" AS "AUFNR"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'resb') }})
WHERE "RSNUM" IS NOT NULL AND trim("RSNUM") != ''
