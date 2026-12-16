-- In Labs, AUDAT is projected from ERDAT, and NETWR and WAERK are separate.
WITH
    orders AS (
        SELECT
            source_id,
            properties -> 'value' -> 'https://hash.ai/@h/types/property-type/net-value/' AS amount,
            properties -> 'value' -> 'https://hash.ai/@h/types/property-type/order-date/' AS ordered
        FROM {{ source('output', 'entities') }}
        WHERE entity_type = 'https://hash.ai/@h/types/entity-type/sales-order/v/1'
    )

SELECT coalesce(s.vbeln, o.source_id) AS invalid_order
FROM {{ ref('cp_vbak') }} AS s
FULL OUTER JOIN orders AS o ON s.vbeln = o.source_id
WHERE s.vbeln IS NULL OR o.source_id IS NULL
    OR (o.amount ->> 'value')::DECIMAL(30, 8) IS DISTINCT FROM s.netwr::DECIMAL(30, 8)
    OR (o.ordered ->> 'value') IS DISTINCT FROM s.audat
    OR (
        s.netwr IS NOT NULL AND (o.amount -> 'metadata' ->> 'dataTypeId')
        IS DISTINCT FROM 'https://hash.ai/@h/types/data-type/' || lower(s.waerk) || '/v/1'
    )
