SELECT
    regexp_replace(trim(k."MATNR"), '^0+(.)', '\1') AS "MATNR",
    k."MAKTX",
    k."SPRAS",
    a."MTART",
    a."MATKL",
    a."MEINS",
    cast(NULL AS VARCHAR) AS "MSTAE"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'makt') }}) AS k
LEFT JOIN (
    SELECT DISTINCT ON (regexp_replace(trim("MATNR"), '^0+(.)', '\1'))
        regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
        trim("MTART") AS "MTART",
        trim("MATKL") AS "MATKL",
        trim("MEINS") AS "MEINS"
    FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mara') }})
) AS a ON a."MATNR" = regexp_replace(trim(k."MATNR"), '^0+(.)', '\1')
WHERE k."MATNR" IS NOT NULL AND trim(k."MATNR") != ''
