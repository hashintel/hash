-- Failure after COMMIT is fatal to the process, never to the durable state.
DELETE FROM queue
WHERE operation_id IN (SELECT operation_id FROM acknowledged);
UPDATE queue SET status = w.status, due_ms = w.due_ms FROM dbt_work AS w
WHERE w.status IN ('failed', 'retry') AND queue.operation_id = w.operation_id
    AND w.operation_id IN (SELECT operation_id FROM results);
DELETE FROM confirmed
WHERE entity_uuid IN (SELECT entity_uuid FROM acknowledged);
INSERT INTO confirmed SELECT
    entity_uuid,
    active,
    left_uuid,
    right_uuid,
    watermark
FROM acknowledged;
