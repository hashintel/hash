-- Every work mutation writes this row too. A concurrent takeover conflicts at
-- commit; a prior takeover fails the token comparison before changing work.
BEGIN;
SELECT CASE WHEN count(*) = 1 THEN TRUE ELSE error('missing or duplicate checkpoint') END
FROM delivery.checkpoint;
UPDATE delivery.checkpoint SET
    generation = coalesce(getvariable('next_generation')::BIGINT, generation),
    revision = CASE
        WHEN writer = getvariable('writer') THEN revision + 1
        ELSE error('delivery writer superseded')
    END;
