-- Both producers supply these fields. Loader-specific columns stay in bronze.
SELECT
    id,
    name,
    team
FROM {{ source('directory', 'people') }}
