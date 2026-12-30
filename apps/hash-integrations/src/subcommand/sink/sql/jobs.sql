SELECT
    w.operation_id,
    w.action,
    w.entity_uuid::VARCHAR AS entity_uuid,
    w.entity_type,
    w.left_uuid::VARCHAR AS left_uuid,
    w.right_uuid::VARCHAR AS right_uuid,
    w.properties::VARCHAR AS properties,
    strftime(make_timestamp(epoch_us(w.decision_at)), '%Y-%m-%dT%H:%M:%S.%fZ') AS decision_at,
    strftime(make_timestamp(epoch_us(h.watermark)), '%Y-%m-%dT%H:%M:%S.%fZ') AS watermark,
    w.attempts,
    w.status,
    w.reason
FROM ready AS r
INNER JOIN dbt_work AS w USING (operation_id)
LEFT JOIN confirmed AS h ON r.entity_uuid = h.entity_uuid
WHERE w.status IN ('pending', 'retry', 'sending')
ORDER BY r.generation ASC, r.ordinal ASC
