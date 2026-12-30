-- Inputs: instance and TEMP changes(ordinal, action, id, kind, label, src, dst, at_time).
-- Synthetic source IDs, deterministic UUIDv5, real Graph types. No dbt or Graph call.
CREATE OR REPLACE TEMP MACRO fixture_id(K) AS (
    WITH
        digest AS (
            SELECT sha1(
                unhex('d6e2c7a1f84b4e3a9c0d5b7f1e3a2d4c')
                || encode(getvariable('instance') || '::fixture::' || k)
            ) AS hex_id
        )

    SELECT (
        hex_id[1:12] || '5' || hex_id[14:16]
        || '89ab'[1 + (('0x' || hex_id[17])::INTEGER & 3)] || hex_id[18:32]
    )::UUID FROM digest
);
CREATE OR REPLACE TEMP TABLE candidate AS
SELECT
    ordinal::BIGINT AS ordinal,
    action,
    fixture_id(id) AS entity_uuid,
    'https://hash.ai/@h/types/entity-type/' || kind || '/v/1' AS entity_type,
    fixture_id(src) AS left_uuid,
    fixture_id(dst) AS right_uuid,
    CASE WHEN label IS NULL THEN json_object('value', json_object())
        ELSE json_object('value', json_object(
                'https://blockprotocol.org/@blockprotocol/types/property-type/name/',
                json_object('value', label, 'metadata', json_object(
                    'dataTypeId',
                    'https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1'
                ))
            ))
    END AS properties,
    at_time::TIMESTAMPTZ AS decision_at
FROM changes;
