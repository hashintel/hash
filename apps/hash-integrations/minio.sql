-- DuckDB CLI sessions only. Keep the dev credentials out of argv and the catalog.
LOAD httpfs;
CREATE SECRET hash_minio (
    TYPE s3,
    KEY_ID getenv('DBT_ENV_SECRET_S3_KEY'),
    SECRET getenv('DBT_ENV_SECRET_S3_SECRET'),
    ENDPOINT getenv('HASH_S3_ENDPOINT'),
    URL_STYLE 'path',
    USE_SSL (getenv('HASH_S3_USE_SSL')::BOOLEAN),
    REGION getenv('AWS_REGION'),
    SCOPE ('s3://' || getenv('HASH_S3_BUCKET') || '/')
);
