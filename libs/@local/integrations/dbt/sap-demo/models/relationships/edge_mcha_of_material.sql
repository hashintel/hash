{{ config(meta=hash_link('of-material', [
    hash_left('batch', '_src_charg', 'MCHA.CHARG', 'SQL expression'),
    hash_right('material', '_target_matnr', 'MAKT.MATNR', 'Normalize identifier'),
    hash_property('expiry-date', 'VFDAT', 'MCHA.VFDAT', data_type='date'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_batch_pairs') }}),

    target AS (SELECT * FROM {{ ref('cp_makt') }}),

    step_mcha_of_material_filter AS (
        SELECT DISTINCT ON (src."CHARG", target."MATNR")
            src."CHARG" AS _src_charg,
            target."MATNR" AS _target_matnr,
            src."VFDAT"
        FROM src INNER JOIN target ON src."MATNR" = target."MATNR"
        ORDER BY src."CHARG", target."MATNR"
    )

SELECT * FROM step_mcha_of_material_filter
