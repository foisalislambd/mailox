# syntax=docker/dockerfile:1.7
FROM rust:1.85-slim-bookworm AS builder

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends pkg-config ca-certificates && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml rustfmt.toml ./
COPY crates ./crates

RUN cargo build --release --bin mailox

FROM debian:bookworm-slim AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl && rm -rf /var/lib/apt/lists/* \
    && useradd --system --uid 10001 --create-home mailox

WORKDIR /etc/mailox
COPY --from=builder /app/target/release/mailox /usr/local/bin/mailox
COPY mailox.example.toml /etc/mailox/mailox.toml

USER mailox
EXPOSE 8080 8443 25 465 587 143 993 995 4190

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/local/bin/mailox"]
CMD ["serve", "--config", "/etc/mailox/mailox.toml"]
