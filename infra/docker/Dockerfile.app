# Linux server application: normal PrintOps UI + API, with an optional runner.
# The runner is a separate process/container; API never starts a second worker.
FROM golang:1.26-alpine AS runner
WORKDIR /src
COPY apps/runner-go/go.mod apps/runner-go/go.sum ./
RUN go mod download
COPY apps/runner-go ./
ARG APP_VERSION
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w -X github.com/phcaradanai/print_ops/apps/runner-go/internal/config.Version=${APP_VERSION}" -o /printops-runner ./cmd/printops-runner

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.json ./
COPY packages/domain ./packages/domain
COPY packages/shared ./packages/shared
COPY packages/adapters ./packages/adapters
COPY apps/api ./apps/api
COPY apps/web ./apps/web
COPY scripts/verify-compiled-cups-adapter.mjs ./scripts/verify-compiled-cups-adapter.mjs
RUN npm ci --no-audit --no-fund
RUN npm run build:packages && npm run build -w apps/api
# The runtime image only ships compiled workspaces. Fail the build when the
# compiled CUPS adapter and the compiled route disagree (stale adapter dist,
# missing contract method, or a route that still swallows every failure into
# CUPS_UNREACHABLE), instead of discovering it at runtime.
RUN node scripts/verify-compiled-cups-adapter.mjs --root /app
RUN VITE_CONTROL_APP=false npm run build -w apps/web

FROM node:22-bookworm-slim
ARG APP_VERSION
ARG SOURCE_REVISION
# `revision` is always populated: some deploy tooling reads that plain label and
# SOURCE_REVISION is empty whenever the image is built without --build-arg (which
# is how 0.1.88 shipped with no revision at all). Pass
#   --build-arg SOURCE_REVISION=$(git rev-parse --short HEAD)
# to populate the OCI revision label too; otherwise it stays empty by design.
LABEL org.opencontainers.image.title="PrintOps App" \
      org.opencontainers.image.version="${APP_VERSION}" \
      org.opencontainers.image.revision="${SOURCE_REVISION}" \
      revision="${APP_VERSION}"
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates tzdata cups-client cups-ipp-utils chromium fonts-noto-core poppler-utils \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system printops && useradd --system --create-home --gid printops printops \
    && mkdir -p /data/releases && chown -R printops:printops /data
WORKDIR /app/apps/api
COPY --from=build /app/node_modules /app/node_modules
COPY --from=build /app/packages/domain/dist /app/packages/domain/dist
COPY --from=build /app/packages/domain/package.json /app/packages/domain/package.json
COPY --from=build /app/packages/shared/dist /app/packages/shared/dist
COPY --from=build /app/packages/shared/package.json /app/packages/shared/package.json
COPY --from=build /app/packages/adapters/dist /app/packages/adapters/dist
COPY --from=build /app/packages/adapters/package.json /app/packages/adapters/package.json
COPY --from=build /app/apps/api/dist ./dist
COPY --from=build /app/apps/api/package.json ./package.json
# Existing API staticRoots resolves ../web/dist from this working directory.
COPY --from=build /app/apps/web/dist /app/apps/web/dist
COPY --from=runner /printops-runner /usr/local/bin/printops-runner
ENV PRINTOPS_APP_VERSION=${APP_VERSION} \
    NODE_ENV=production HOST=0.0.0.0 PORT=3001 \
    DB_MODE=sqlite STORAGE_PROVIDER=local PRINTOPS_DATA_DIR=/data PRINTOPS_DB_PATH=/data/printops.db \
    PRINTOPS_RELEASES_DIR=/data/releases PRINTOPS_DEVICE_IDENTITY_PATH=/data/device-identity.json \
    SQL_WASM_PATH=/app/node_modules/sql.js/dist/sql-wasm.wasm \
    CUPS_SERVER=/run/cups/cups.sock \
    PRINTOPS_DEV_SEED=false PRINTOPS_RUNTIME_MODE=linux-server PRINTOPS_LOCAL_WORKER=true \
    PRINTOPS_DISCOVERY_RUNNER_JOBS_ENABLED=false \
    PRINTOPS_JOBS_ENABLED=false \
    PRINTOPS_SHUTDOWN_TIMEOUT_MS=20000
USER printops
EXPOSE 3001
# Readiness, not liveness: /health is a constant 200 and therefore cannot detect
# a task whose SQLite store is closed or unusable. /health/ready probes the store
# and returns 503 during graceful shutdown, which is what makes Docker/Swarm
# replace a broken or draining task instead of routing requests to it.
STOPSIGNAL SIGTERM
# timeout 10s: a synchronous sql.js snapshot on a slow volume can block the
# event loop several seconds; a 3 s budget made the task look dead and Swarm
# restarted it in a loop.
HEALTHCHECK --interval=10s --timeout=10s --start-period=60s --start-interval=5s --retries=6 \
    CMD node -e "fetch('http://127.0.0.1:3001/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/server.js"]
