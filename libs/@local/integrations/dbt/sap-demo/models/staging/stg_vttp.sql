SELECT
    regexp_replace(trim("TKNUM"), '^0+(.)', '\1') AS "TKNUM",
    "TPNUM",
    regexp_replace(trim("VBELN"), '^0+(.)', '\1') AS "VBELN"
FROM (SELECT COLUMNS(*)::VARCHAR FROM {{ source('sap', 'vttp') }})
WHERE "TKNUM" IS NOT NULL AND trim("TKNUM") != ''
