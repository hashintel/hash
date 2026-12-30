-- The version identifies the completed Gold data. A later commit appends the publication.
CREATE TEMP VIEW input_publications AS
SELECT
    version AS generation,
    instance,
    tables,
    counts
FROM lake.hash_projection.publications;

CREATE TEMP VIEW input_stream AS
SELECT
    min(instance) AS instance,
    max(generation) AS generation
FROM input_publications
HAVING count(DISTINCT instance) = 1 AND min(generation) > 0
    AND count(*) = count(DISTINCT generation);
