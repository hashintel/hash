-- Labs supplies ERDAT (creation date), not the separate order date AUDAT.
-- Keep the currency alongside the amount for per-row Graph data types.
WITH
    headers AS (
        SELECT
            trim(vbeln::VARCHAR) AS vbeln,
            auart::VARCHAR AS auart,
            kunnr::VARCHAR AS kunnr,
            try_strptime(trim(erdat::VARCHAR), '%Y%m%d')::DATE AS erdat,
            strptime(nullif(trim(vdatu::VARCHAR), ''), '%Y%m%d')::DATE AS vdatu,
            netwr,
            waerk::VARCHAR AS waerk
        FROM {{ source('sap', 'vbak') }}
    )

SELECT
    *,
    erdat AS audat,
    -- Optional SAP fields that the mock does not expose.
    NULL::VARCHAR AS vkorg,
    NULL::VARCHAR AS vtweg,
    NULL::VARCHAR AS spart,
    NULL::VARCHAR AS bstnk,
    NULL::VARCHAR AS ernam
FROM headers
WHERE vbeln != '' AND erdat >= DATE '2000-01-01'
