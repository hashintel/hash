SELECT
    id,
    team
FROM {{ ref('people') }}
