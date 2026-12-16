SELECT
    "MBLNR",
    "MJAHR",
    "MATNR",
    "WERKS",
    "LGORT",
    "CHARG",
    "BWART",
    cast(NULL AS VARCHAR) AS "LIFNR",
    "KUNNR",
    cast(NULL AS VARCHAR) AS "EBELN",
    cast(NULL AS VARCHAR) AS "EBELP",
    "AUFNR",
    "SHKZG",
    "MEINS",
    cast(NULL AS VARCHAR) AS "RSNUM",
    CASE WHEN regexp_matches(trim("BUDAT"), '^[0-9]{8}$')
            THEN substr(trim("BUDAT"), 1, 4) || '-' || substr(trim("BUDAT"), 5, 2) || '-' || substr(trim("BUDAT"), 7, 2)
        ELSE nullif(trim("BUDAT"), '')
    END AS "BUDAT",
    "XBLNR" AS "SMBLN",
    "ZEILE",
    CASE
        WHEN trim("BWART") LIKE '3%' OR trim("BWART") IN ('641', '642', '647') THEN 'Transfer'
        WHEN trim("SHKZG") = 'S' THEN 'Goods Receipt'
        ELSE 'Goods Issue'
    END AS "MVT_CATEGORY",
    CASE WHEN trim("SHKZG") = 'S' THEN 'Increase' ELSE 'Decrease' END AS "MVT_DIRECTION",
    abs(coalesce(try_cast("MENGE" AS DOUBLE), 0)) AS "MENGE"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'matdoc') }})
WHERE "MBLNR" IS NOT NULL AND trim("MBLNR") != ''
    AND coalesce(trim("BWART"), '') != ''
    AND try_cast(try_strptime(trim("BUDAT"), '%Y%m%d') AS DATE) >= DATE '2000-01-01'
    AND trim("WERKS") IN ('1000', '2000', '3000', '4000', '5000')
