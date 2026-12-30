FROM rust:slim AS builder
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends build-essential pkg-config libssl-dev protobuf-compiler libprotobuf-dev clang cmake git
COPY rust-toolchain.toml ./
RUN --mount=type=secret,id=build_ca,target=/usr/local/share/ca-certificates/build.crt \
    update-ca-certificates && rustup toolchain install "$(cut -d '"' -f2 rust-toolchain.toml | grep '^nightly-')" --profile minimal
COPY Cargo.toml Cargo.lock ./
COPY .cargo .cargo
COPY apps apps
COPY libs libs
COPY tests tests
RUN --mount=type=cache,target=/usr/local/cargo/registry --mount=type=cache,target=/src/target \
    RUSTUP_TOOLCHAIN="$(cut -d '"' -f2 rust-toolchain.toml | grep '^nightly-')" CARGO_PROFILE_DEV_DEBUG=0 \
    cargo build --locked -j 3 -p hash-integrations && cp target/debug/hash-integrations /usr/local/bin/

FROM python:3.12-slim-trixie AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends jq curl socat && rm -rf /var/lib/apt/lists/* \
    && pip install --no-cache-dir duckdb-cli==2.0.1 \
    && duckdb -no-agent -bail -c 'install httpfs; install postgres; install ducklake;'
WORKDIR /hash
COPY apps/hash-integrations/minio.sql apps/hash-integrations/

FROM runtime AS lake
RUN apt-get update && apt-get install -y --no-install-recommends postgresql-client && rm -rf /var/lib/apt/lists/*

FROM runtime AS dbt
RUN pip install --no-cache-dir dbt-oss==2.0.15
COPY libs/@local/integrations/dbt/driver.sh /tmp/driver.sh
RUN bash /tmp/driver.sh /usr/local/lib && ldconfig
ENV LD_LIBRARY_PATH=/usr/local/lib
COPY libs/@local/integrations/dbt/profiles.yml libs/@local/integrations/dbt/
COPY libs/@local/integrations/dbt/graph/packages /graph/packages

FROM dbt AS project
COPY apps/hash-integrations/watch_dbt.py apps/hash-integrations/
WORKDIR /project
ENV DBT_PROFILES_DIR=/hash/libs/@local/integrations/dbt \
    DBT_PACKAGES_INSTALL_PATH=/graph/packages \
    HASH_DBT_ONTOLOGY=/project/ontology.json \
    DBT_TARGET_PATH=/tmp/dbt/target DBT_LOG_PATH=/tmp/dbt/logs \
    DBT_SEND_ANONYMOUS_USAGE_STATS=false DBT_DISABLE_VERSION_CHECK=true
ENTRYPOINT ["dbt"]
CMD ["run"]

FROM runtime AS sink
COPY --from=builder /usr/local/bin/hash-integrations /usr/local/bin/
ENTRYPOINT ["hash-integrations", "sink", "--dbt-snapshots"]
