SELECT
    p."VBELN",
    p."POSNR",
    p."MATNR",
    p."WERKS",
    cast(NULL AS VARCHAR) AS "CHARG",
    cast(NULL AS VARCHAR) AS "LGORT",
    p."LFIMG",
    cast(NULL AS VARCHAR) AS "VRKME",
    f."VBELN" AS "VGBEL",
    f."POSNN" AS "VGPOS",
    cast(NULL AS VARCHAR) AS "MATKL",
    cast(NULL AS VARCHAR) AS "ERDAT",
    cast(NULL AS VARCHAR) AS "ERNAM"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'lips') }}) AS p
LEFT JOIN (
    SELECT DISTINCT ON (trim("VBELN_N"), trim("POSNN_N"))
        trim("VBELN_N") AS "VBELN_N",
        trim("POSNN_N") AS "POSNN_N",
        trim("VBELN") AS "VBELN",
        trim("POSNN") AS "POSNN"
    FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'vbfa') }})
    WHERE trim("VBTYP_N") = 'J'
) AS f ON trim(p."VBELN") = f."VBELN_N" AND trim(p."POSNR") = f."POSNN_N"
WHERE p."VBELN" IS NOT NULL AND trim(p."VBELN") != ''
    AND trim(p."WERKS") IN ('1000', '2000', '3000', '4000', '5000')
