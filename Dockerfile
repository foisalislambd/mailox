# syntax=docker/dockerfile:1.7
FROM node:22-alpine AS web-builder

WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM rust:1-slim-bookworm AS builder

WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    pkg-config ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY Cargo.toml Cargo.lock rustfmt.toml README.md ./
COPY src ./src
COPY migrations ./migrations

RUN cargo build --release --locked --bin mailox \
    && strip /app/target/release/mailox

FROM debian:bookworm-slim AS runtime

LABEL org.opencontainers.image.title="mailox" \
      org.opencontainers.image.description="Mailox unified Rust mail control plane, Admin API/UI, JMAP/DAV Webmail, ACME TLS, and Watchdog" \
      org.opencontainers.image.source="https://github.com/foisalislambd/mailox" \
      org.opencontainers.image.licenses="MIT OR Apache-2.0"

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 mailox \
    && useradd --system --uid 10001 --gid 10001 --home-dir /var/lib/mailox --shell /usr/sbin/nologin mailox \
    && mkdir -p /etc/mailox /app/web/dist /var/lib/mailox/data /var/lib/mailox/certs /var/lib/mailox/backups \
    && chown -R mailox:mailox /etc/mailox /app/web /var/lib/mailox

ENV MAILOX_WEB_DIST=/app/web/dist

WORKDIR /var/lib/mailox
COPY --from=builder /app/target/release/mailox /usr/local/bin/mailox
COPY --from=web-builder --chown=mailox:mailox /src/web/dist /app/web/dist
COPY --chown=mailox:mailox mailox.example.toml /etc/mailox/mailox.toml

USER mailox:mailox
EXPOSE 8080 8443

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:8080/healthz || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/mailox"]
CMD ["serve", "--config", "/etc/mailox/mailox.toml"]
