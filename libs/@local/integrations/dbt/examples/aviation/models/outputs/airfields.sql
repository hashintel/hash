SELECT DISTINCT airport_code AS source_id
FROM {{ source('aviation', 'aircraft') }}
WHERE airport_code IS NOT NULL
