SELECT
    "EBELN",
    "EBELP",
    "MATNR",
    "WERKS",
    "LOEKZ",
    "MENGE",
    "MEINS"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'ekpo') }})
WHERE "EBELN" IS NOT NULL AND trim("EBELN") != ''
    AND coalesce(trim("LOEKZ"), '') != 'L'
    AND trim("WERKS") = '1000'
