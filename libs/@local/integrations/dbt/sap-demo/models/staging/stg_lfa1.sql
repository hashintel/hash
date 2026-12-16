SELECT
    "LIFNR",
    "NAME1"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'lfa1') }})
WHERE "LIFNR" IS NOT NULL AND trim("LIFNR") != ''
    AND coalesce(trim("LOEVM"), '') != 'X'
