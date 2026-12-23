FROM rust:slim AS builder
WORKDIR /src
RUN apt-get update && apt-get install -y --no-install-recommends build-essential pkg-config libssl-dev protobuf-compiler clang cmake git
COPY rust-toolchain.toml ./
RUN rustup toolchain install "$(cut -d '"' -f2 rust-toolchain.toml | grep '^nightly-')" --profile minimal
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

FROM runtime AS transform
RUN pip install --no-cache-dir dbt-oss==2.0.15
COPY libs/@local/integrations/dbt/driver.sh /tmp/driver.sh
RUN bash /tmp/driver.sh /usr/local/lib && ldconfig
ENV LD_LIBRARY_PATH=/usr/local/lib
COPY libs/@local/integrations/dbt/run.sh libs/@local/integrations/dbt/profiles.yml libs/@local/integrations/dbt/
COPY libs/@local/integrations/dbt/graph libs/@local/integrations/dbt/graph
ENTRYPOINT ["/hash/libs/@local/integrations/dbt/run.sh", "/project", "/workspace"]

FROM runtime AS sink
COPY --from=builder /usr/local/bin/hash-integrations /usr/local/bin/
ENTRYPOINT ["hash-integrations", "deliver", "--catalog", "/workspace/graph.ducklake", "--publication", "/workspace/published.json"]
