SELECT
    registration AS source_id,
    model
FROM {{ source('aviation', 'aircraft') }}
