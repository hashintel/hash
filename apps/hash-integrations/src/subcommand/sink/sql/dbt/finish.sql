UPDATE delivery.work AS w SET
    status = 'delivered', properties = NULL, reason = a.outcome, due_ms = NULL,
    edition_id = a.edition_id, watermark = a.watermark
FROM acknowledged AS a
WHERE w.status = 'sending' AND w.operation_id = a.operation_id;

UPDATE delivery.work AS w SET
    status = r.status, reason = r.outcome, due_ms = epoch_ms(current_timestamp) + r.delay_ms
FROM results AS r
WHERE w.status = 'sending' AND w.operation_id = r.operation_id AND r.status != 'confirmed';
