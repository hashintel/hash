SELECT
    id,
    name,
    team
FROM {{ ref('stg_people') }}
