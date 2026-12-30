BEGIN;
CREATE SCHEMA IF NOT EXISTS delivery;
CREATE TABLE delivery.checkpoint (
    instance VARCHAR NOT NULL, web UUID NOT NULL, actor UUID NOT NULL, generation BIGINT NOT NULL,
    writer UUID NOT NULL, revision BIGINT NOT NULL
);
INSERT INTO delivery.checkpoint
VALUES (getvariable('instance'), getvariable('web')::UUID, getvariable('actor')::UUID, 0, uuid(), 0);
