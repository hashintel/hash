-- DuckDB CLI sessions only. Keep the dev credentials out of argv and the catalog.
LOAD httpfs;
CREATE SECRET hash_minio (
    TYPE s3,
    KEY_ID getenv('DBT_ENV_SECRET_S3_KEY'),
    SECRET getenv('DBT_ENV_SECRET_S3_SECRET'),
    ENDPOINT coalesce(nullif(getenv('HASH_MINIO_ENDPOINT'), ''), '127.0.0.1:9000'),
    URL_STYLE 'path',
    USE_SSL FALSE,
    REGION 'us-east-1',
    SCOPE 's3://hash-integrations/'
);
