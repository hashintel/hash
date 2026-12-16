SELECT
    c."MATNR",
    c."WERKS",
    a."MEINS",
    cast(NULL AS VARCHAR) AS "PLIFZ",
    cast(NULL AS VARCHAR) AS "WEBAZ",
    cast(NULL AS VARCHAR) AS "DZEIT",
    cast(NULL AS VARCHAR) AS "DISMM",
    c."BESKZ",
    c."DISPO",
    cast(NULL AS VARCHAR) AS "DISLS",
    cast(NULL AS VARCHAR) AS "MMSTA",
    c."EISBE",
    c."BSTMI",
    c."BSTMA",
    c."BSTFE",
    c."BSTRF"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'marc') }}) AS c
LEFT JOIN (
    SELECT DISTINCT ON (regexp_replace(trim("MATNR"), '^0+(.)', '\1'))
        regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
        trim("MEINS") AS "MEINS"
    FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mara') }})
) AS a ON a."MATNR" = regexp_replace(trim(c."MATNR"), '^0+(.)', '\1')
WHERE c."MATNR" IS NOT NULL AND trim(c."MATNR") != ''
    AND trim(c."WERKS") = '1000'
