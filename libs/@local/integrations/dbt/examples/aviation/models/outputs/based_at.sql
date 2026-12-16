SELECT
    registration AS aircraft_id,
    airport_code AS airfield_id
FROM {{ source('aviation', 'aircraft') }}
WHERE airport_code IS NOT NULL
