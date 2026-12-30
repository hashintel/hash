CREATE SCHEMA bronze;
CREATE TABLE bronze.people AS
SELECT * FROM (VALUES (1, 'Alice', 'Engineering'), (2, 'Bob', 'Engineering')) AS t (id, name, team);
