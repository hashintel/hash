SELECT
    regexp_replace(trim("TKNUM"), '^0+(.)', '\1') AS "TKNUM",
    "ROUTE",
    CASE WHEN regexp_matches(trim("DTTRG"), '^[0-9]{8}$')
            THEN substr(trim("DTTRG"), 1, 4) || '-' || substr(trim("DTTRG"), 5, 2) || '-' || substr(trim("DTTRG"), 7, 2)
        ELSE nullif(trim("DTTRG"), '')
    END AS "DATBG",
    CASE WHEN regexp_matches(trim("DTDIS"), '^[0-9]{8}$')
            THEN substr(trim("DTDIS"), 1, 4) || '-' || substr(trim("DTDIS"), 5, 2) || '-' || substr(trim("DTDIS"), 7, 2)
        ELSE nullif(trim("DTDIS"), '')
    END AS "DTABF",
    cast(NULL AS VARCHAR) AS "DATEN",
    cast(NULL AS VARCHAR) AS "DPTEN",
    cast(NULL AS VARCHAR) AS "ERNAM",
    CASE WHEN regexp_matches(trim("ERDAT"), '^[0-9]{8}$')
            THEN substr(trim("ERDAT"), 1, 4) || '-' || substr(trim("ERDAT"), 5, 2) || '-' || substr(trim("ERDAT"), 7, 2)
        ELSE nullif(trim("ERDAT"), '')
    END AS "ERDAT"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'vttk') }})
WHERE "TKNUM" IS NOT NULL AND trim("TKNUM") != ''
