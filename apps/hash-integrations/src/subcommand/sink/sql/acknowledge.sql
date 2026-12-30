-- Results are loaded into a TEMP table before opening this transaction.
CREATE OR REPLACE TEMP TABLE acknowledged AS
SELECT
    w.operation_id,
    rdy.generation,
    w.ordinal,
    w.entity_uuid,
    w.attempts,
    w.left_uuid,
    w.right_uuid,
    starts_with(w.action, 'upsert_') AS active,
    r.edition_id,
    r.decision_start,
    h.entity_uuid IS NOT NULL AS replaces_head,
    r.outcome,
    greatest(w.decision_at, r.decision_start, h.watermark) AS watermark
FROM dbt_work AS w INNER JOIN results AS r USING (operation_id)
INNER JOIN ready AS rdy USING (operation_id)
LEFT JOIN confirmed AS h ON w.entity_uuid = h.entity_uuid
WHERE r.status = 'confirmed' AND w.status = 'sending';
