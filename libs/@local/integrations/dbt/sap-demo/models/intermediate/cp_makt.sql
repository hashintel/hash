{{ config(meta=hash_entity('material', [
    hash_identity('MATNR', 'MAKT.MATNR', 'Normalize identifier'),
    hash_property('https://blockprotocol.org/@blockprotocol/types/property-type/name/v/1', 'MAKTX', 'MAKT.MAKTX'),
    hash_property('language', 'LANGUAGE_NAME', 'MAKT.SPRAS', 'SQL expression'),
    hash_property('material-number', 'MATNR', 'MAKT.MATNR', 'Normalize identifier'),
    hash_property('material-type', 'MTART', 'MARA.MTART', 'SQL expression'),
    hash_property('material-group', 'MATKL', 'MARA.MATKL', 'SQL expression'),
    hash_property('unit-of-measure', 'MEINS', 'MARA.MEINS', 'SQL expression'),
    hash_property('status', 'MSTAE', [], 'Unavailable in mock'),
])) }}

WITH
    matdoc_ref AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    ekpo_ref AS (SELECT * FROM {{ ref('cp_ekpo') }}),

    vbap_ref AS (SELECT * FROM {{ ref('cp_vbap') }}),

    afpo_ref AS (SELECT * FROM {{ ref('cp_afpo') }}),

    lips_ref AS (SELECT * FROM {{ ref('cp_lips') }}),

    resb_ref AS (SELECT * FROM {{ ref('cp_resb') }}),

    mast_ref AS (SELECT * FROM {{ ref('cp_mast') }}),

    mat_ref AS (SELECT * FROM {{ ref('cp_site_materials') }}),

    lang AS (SELECT * FROM {{ ref('cp_language_names') }}),

    step_makt_gate AS (
        SELECT i.*
        FROM {{ ref('stg_makt') }} AS i
        WHERE regexp_replace(trim(i."MATNR"), '^0+(.)', '\1') IN (SELECT "MATNR" FROM mat_ref)
            AND regexp_replace(trim(i."MATNR"), '^0+(.)', '\1') IN (
                SELECT "MATNR" FROM matdoc_ref
                UNION
                SELECT "MATNR" FROM ekpo_ref
                UNION
                SELECT "MATNR" FROM vbap_ref
                UNION
                SELECT "MATNR" FROM afpo_ref
                UNION
                SELECT "MATNR" FROM lips_ref
                UNION
                SELECT "MATNR" FROM resb_ref
                UNION
                SELECT "MATNR" FROM mast_ref
            )
    ),

    step_makt_dedup AS (
        SELECT DISTINCT ON ("MATNR") * FROM step_makt_gate
    ),

    step_makt_language AS (
        SELECT
            i.*,
            coalesce(lang."LANGUAGE", i."SPRAS") AS "LANGUAGE_NAME"
        FROM step_makt_dedup AS i
        LEFT JOIN lang ON upper(trim(i."SPRAS")) = lang."CODE"
    )

SELECT * FROM step_makt_language
