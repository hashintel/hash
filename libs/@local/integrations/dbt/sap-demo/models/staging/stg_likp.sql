SELECT
    NULL::VARCHAR AS "KODAT",
    "VBELN",
    "LFART",
    CASE WHEN regexp_matches(trim("LFDAT"), '^[0-9]{8}$')
            THEN substr(trim("LFDAT"), 1, 4) || '-' || substr(trim("LFDAT"), 5, 2) || '-' || substr(trim("LFDAT"), 7, 2)
        ELSE nullif(trim("LFDAT"), '')
    END AS "LFDAT",
    cast(NULL AS VARCHAR) AS "WADAT",
    cast(NULL AS VARCHAR) AS "WADAT_IST",
    "KUNNR",
    cast(NULL AS VARCHAR) AS "VSTEL",
    cast(NULL AS VARCHAR) AS "INCO1",
    CASE WHEN regexp_matches(trim("LFDAT"), '^[0-9]{8}$')
            THEN substr(trim("LFDAT"), 1, 4) || '-' || substr(trim("LFDAT"), 5, 2) || '-' || substr(trim("LFDAT"), 7, 2)
        ELSE nullif(trim("LFDAT"), '')
    END AS "ERDAT",
    cast(NULL AS VARCHAR) AS "ERNAM"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'likp') }})
WHERE "VBELN" IS NOT NULL AND trim("VBELN") != ''
    AND try_cast(try_strptime(trim("LFDAT"), '%Y%m%d') AS DATE) >= DATE '2000-01-01'
