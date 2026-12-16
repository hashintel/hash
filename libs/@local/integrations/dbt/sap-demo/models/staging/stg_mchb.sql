SELECT
    regexp_replace(trim(b."MATNR"), '^0+(.)', '\1') AS "MATNR",
    trim(b."WERKS") AS "WERKS",
    trim(b."CHARG") AS "CHARG",
    sum(try_cast(b."CLABS" AS DOUBLE)) AS "CLABS",
    sum(try_cast(b."CINSM" AS DOUBLE)) AS "CINSM",
    sum(try_cast(b."CEINM" AS DOUBLE)) AS "CEINM",
    sum(try_cast(b."CSPEM" AS DOUBLE)) AS "CSPEM",
    coalesce(any_value(m."MEINS"), 'PC') AS "MEINS"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mcha') }}) AS b
LEFT JOIN (
    SELECT DISTINCT ON (regexp_replace(trim("MATNR"), '^0+(.)', '\1'))
        regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
        trim("MEINS") AS "MEINS"
    FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mara') }})
) AS m ON m."MATNR" = regexp_replace(trim(b."MATNR"), '^0+(.)', '\1')
WHERE trim(b."CHARG") != '' AND coalesce(trim(b."LVORM"), '') != 'X'
    AND trim(b."WERKS") IN ('1000', '2000', '3000', '4000', '5000')
GROUP BY 1, 2, 3
