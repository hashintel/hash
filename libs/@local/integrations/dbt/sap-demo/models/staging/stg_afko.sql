SELECT
    "AUFNR",
    CASE WHEN regexp_matches(trim("GSTRP"), '^[0-9]{8}$')
            THEN substr(trim("GSTRP"), 1, 4) || '-' || substr(trim("GSTRP"), 5, 2) || '-' || substr(trim("GSTRP"), 7, 2)
        ELSE nullif(trim("GSTRP"), '')
    END AS "GSTRS",
    cast(NULL AS VARCHAR) AS "GETRI",
    cast(NULL AS VARCHAR) AS "FTRMP",
    cast(NULL AS VARCHAR) AS "GSTRI",
    cast(NULL AS VARCHAR) AS "STLAL"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'afko') }})
WHERE "AUFNR" IS NOT NULL AND trim("AUFNR") != ''
    AND (
        coalesce(trim("GSTRP"), '') = ''
        OR try_cast(try_strptime(trim("GSTRP"), '%Y%m%d') AS DATE) >= DATE '2000-01-01'
    )
