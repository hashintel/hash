{{ config(meta=hash_entity('site', [
    hash_identity('WERKS', 'T001W.WERKS', 'SQL expression'),
    hash_property('https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1', 'NAME1', 'T001W.NAME1', 'SQL expression'),
    hash_property('site-code', 'WERKS', 'T001W.WERKS', 'SQL expression'),
    hash_property('street-address', 'STRAS', 'T001W.STRAS', 'SQL expression'),
    hash_property('city', 'ORT01', 'T001W.ORT01', 'SQL expression'),
    hash_property('region', 'REGIO', 'T001W.REGIO', 'SQL expression'),
    hash_property('postal-code', 'PSTLZ', 'T001W.PSTLZ', 'SQL expression'),
    hash_property('country', 'LAND1', 'T001W.LAND1', 'SQL expression'),
])) }}

WITH
    matdoc_ref AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    ekpo_ref AS (SELECT * FROM {{ ref('cp_ekpo') }}),

    afpo_ref AS (SELECT * FROM {{ ref('cp_afpo') }}),

    lips_ref AS (SELECT * FROM {{ ref('cp_lips') }}),

    resb_ref AS (SELECT * FROM {{ ref('cp_resb') }}),

    step_t001w_gate AS (
        SELECT i.* FROM {{ ref('stg_t001w') }} AS i
        WHERE trim(i."WERKS") IN (
                SELECT trim("WERKS") FROM matdoc_ref
                UNION
                SELECT trim("WERKS") FROM ekpo_ref
                UNION
                SELECT trim("DWERK") FROM afpo_ref
                UNION
                SELECT trim("WERKS") FROM lips_ref
                UNION
                SELECT trim("WERKS") FROM resb_ref
            )
    ),

    step_t001w_dedup AS (
        SELECT DISTINCT ON ("WERKS") * FROM step_t001w_gate
    )

SELECT * FROM step_t001w_dedup
