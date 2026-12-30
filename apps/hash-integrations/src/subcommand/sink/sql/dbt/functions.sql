CREATE OR REPLACE TEMP MACRO operation_key(NAMESPACE, VERSION_ID, ENTITY_ID) AS
sha256(to_json(row('hash-gold-v1', namespace, version_id, entity_id))::VARCHAR);
