{{ config(meta=hash_link('posted-against', [
    hash_left('material-document', '_sap_id', ['MATDOC.BUDAT', 'MATDOC.MBLNR', 'MATDOC.MJAHR', 'MATDOC.SHKZG', 'MATDOC.ZEILE'], 'Construct composite ID'),
    hash_right('production-order', 'AUFNR', 'MATDOC.AUFNR', 'Normalize identifier'),
])) }}

WITH
    src AS (SELECT * FROM {{ ref('cp_matdoc') }}),

    target AS (SELECT * FROM {{ ref('cp_afko') }}),

    step_matdoc_aufnr_filter AS (
        SELECT src.* FROM src INNER JOIN target ON src."AUFNR" = target."AUFNR"
    )

SELECT * FROM step_matdoc_aufnr_filter
