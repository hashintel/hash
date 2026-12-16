SELECT DISTINCT
    team,
    team AS name
FROM {{ ref('people') }}
