SELECT
    "EBELN",
    CASE WHEN regexp_matches(trim("BEDAT"), '^[0-9]{8}$')
            THEN substr(trim("BEDAT"), 1, 4) || '-' || substr(trim("BEDAT"), 5, 2) || '-' || substr(trim("BEDAT"), 7, 2)
        ELSE nullif(trim("BEDAT"), '')
    END AS "BEDAT",
    CASE WHEN regexp_matches(trim("AEDAT"), '^[0-9]{8}$')
            THEN substr(trim("AEDAT"), 1, 4) || '-' || substr(trim("AEDAT"), 5, 2) || '-' || substr(trim("AEDAT"), 7, 2)
        ELSE nullif(trim("AEDAT"), '')
    END AS "AEDAT",
    "LIFNR",
    "BSART",
    "EKORG",
    "EKGRP",
    "WAERS" AS "WAERK"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'ekko') }})
WHERE "EBELN" IS NOT NULL AND trim("EBELN") != ''
    AND try_cast(try_strptime(trim("BEDAT"), '%Y%m%d') AS DATE) >= DATE '2000-01-01'
