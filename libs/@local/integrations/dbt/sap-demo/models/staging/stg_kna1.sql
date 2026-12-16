SELECT
    "KUNNR",
    "NAME1",
    "ORT01",
    "PSTLZ",
    "LAND1",
    cast(NULL AS VARCHAR) AS "STRAS",
    cast(NULL AS VARCHAR) AS "REGIO",
    cast(NULL AS VARCHAR) AS "BRSCH",
    CASE WHEN regexp_matches(trim("ERDAT"), '^[0-9]{8}$')
            THEN substr(trim("ERDAT"), 1, 4) || '-' || substr(trim("ERDAT"), 5, 2) || '-' || substr(trim("ERDAT"), 7, 2)
        ELSE nullif(trim("ERDAT"), '')
    END AS "ERDAT"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'kna1') }})
WHERE "KUNNR" IS NOT NULL AND trim("KUNNR") != ''
