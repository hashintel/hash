SELECT
    regexp_replace(trim(a."MATNR"), '^0+(.)', '\1') AS "MATNR",
    trim(a."WERKS") AS "WERKS",
    trim(a."CHARG") AS "CHARG",
    CASE WHEN regexp_matches(trim(a."ERSDA"), '^[0-9]{8}$')
            THEN substr(trim(a."ERSDA"), 1, 4)
                || '-'
                || substr(trim(a."ERSDA"), 5, 2)
                || '-'
                || substr(trim(a."ERSDA"), 7, 2)
        ELSE nullif(trim(a."ERSDA"), '')
    END AS "ERSDA",
    CASE WHEN regexp_matches(trim(a."VFDAT"), '^[0-9]{8}$')
            THEN substr(trim(a."VFDAT"), 1, 4)
                || '-'
                || substr(trim(a."VFDAT"), 5, 2)
                || '-'
                || substr(trim(a."VFDAT"), 7, 2)
        ELSE nullif(trim(a."VFDAT"), '')
    END AS "VFDAT",
    coalesce(m."MEINS", 'PC') AS "MEINS"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mcha') }}) AS a
LEFT JOIN (
    SELECT DISTINCT ON (regexp_replace(trim("MATNR"), '^0+(.)', '\1'))
        regexp_replace(trim("MATNR"), '^0+(.)', '\1') AS "MATNR",
        trim("MEINS") AS "MEINS"
    FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'mara') }})
) AS m ON m."MATNR" = regexp_replace(trim(a."MATNR"), '^0+(.)', '\1')
WHERE a."CHARG" IS NOT NULL AND trim(a."CHARG") != ''
    AND a."MATNR" IS NOT NULL AND trim(a."MATNR") != ''
