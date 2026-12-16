{{ config(meta=hash_entity('sales-order', [
    hash_identity('VBELN', 'VBAK.VBELN', 'Normalize identifier'),
    hash_property('sales-order-number', 'VBELN', 'VBAK.VBELN', 'Normalize identifier'),
    hash_property('sales-document-type', 'AUART', 'VBAK.AUART'),
    hash_property('sales-organization', 'VKORG', [], 'Unavailable in mock'),
    hash_property('distribution-channel', 'VTWEG', [], 'Unavailable in mock'),
    hash_property('division', 'SPART', [], 'Unavailable in mock'),
    hash_property('customer-reference', 'BSTNK', [], 'Unavailable in mock'),
    hash_property('currency-code', 'WAERK', 'VBAK.WAERK'),
    hash_property('net-value', 'NETWR', ['VBAK.NETWR', 'VBAK.WAERK'], currency='WAERK'),
    hash_property('order-date', 'AUDAT', 'VBAK.ERDAT', data_type='date'),
    hash_property('requested-delivery-date', 'VDATU', 'VBAK.VDATU', data_type='date'),
])) }}

-- Only orders with an eligible item belong to this integration.
WITH
    orders AS (
        SELECT
            * REPLACE (
                regexp_replace(trim(vbeln), '^0+(.)', '\1') AS vbeln,
                regexp_replace(trim(kunnr), '^0+(.)', '\1') AS kunnr
            )
        FROM {{ ref('stg_vbak') }}
    )

SELECT DISTINCT ON (vbeln) orders.*
FROM orders
SEMI JOIN {{ ref('cp_vbap_keys') }} USING (vbeln)
ORDER BY vbeln ASC, erdat DESC, kunnr ASC, netwr ASC, waerk ASC, auart ASC, vdatu ASC
