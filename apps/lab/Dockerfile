# node:26-alpine
FROM docker.io/library/node@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS alpine
ARG APK_REFRESH
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates tini

FROM alpine AS base
ENV PNPM_HOME=/pnpm PATH="/pnpm/bin:/pnpm:${PATH}" CI=true TURBO_TELEMETRY_DISABLED=1
RUN npm install --global corepack@0.36.0 && corepack enable
COPY package.json /tmp/package.json
RUN cd /tmp && pnpm add --global "turbo@$(node -p "require('/tmp/package.json').devDependencies.turbo")"
WORKDIR /app

FROM base AS pruner
COPY . .
RUN turbo prune lab --docker

FROM base AS builder
COPY --from=pruner /app/out/json/ .
RUN --mount=type=cache,id=lab-pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY --from=pruner /app/out/full/ .
ARG BUILD_VERSION=dev
ARG BUILD_REVISION=unknown
RUN pnpm_config_verify_deps_before_run=false turbo build --filter=lab
WORKDIR /app/apps/lab
RUN node scripts/build-cli.mjs migrate bootstrap sync notifications privacy restore-acceptance
RUN mkdir -p /app/certs && wget -q https://truststore.pki.rds.amazonaws.com/eu-central-1/eu-central-1-bundle.pem -O /app/certs/eu-central-1-bundle.pem

FROM builder AS dependencies
WORKDIR /app
# Both the SQL kernel and lz4 ship their musl bindings as optional dependencies.
RUN --mount=type=cache,id=lab-pnpm,target=/pnpm/store pnpm --filter lab deploy --prod --ignore-scripts --legacy /dependencies

FROM alpine AS runner
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /opt/yarn-v* /usr/local/bin/yarn /usr/local/bin/yarnpkg
WORKDIR /app
COPY --from=dependencies /dependencies/node_modules ./node_modules
COPY --from=builder /app/certs ./certs
COPY --from=builder /app/apps/lab/.output ./.output
COPY --from=builder /app/apps/lab/.local/cli ./scripts
COPY --from=builder /app/apps/lab/drizzle ./drizzle
COPY --from=builder /app/apps/lab/package.json ./package.json
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DB_TLS_CA_FILE=/app/certs/eu-central-1-bundle.pem
ARG BUILD_VERSION=dev
ARG BUILD_REVISION=unknown
LABEL org.opencontainers.image.version=$BUILD_VERSION org.opencontainers.image.revision=$BUILD_REVISION
USER node
RUN --mount=type=bind,from=builder,source=/app/apps/lab/scripts,target=/checks node scripts/migrate.mjs --check && node scripts/bootstrap.mjs --check \
    && node -e 'for (const base of [".", ".output/server"]) { const load = require("node:module").createRequire(require("node:path").resolve(base,"package.json")); load("@databricks/sql"); load("@databricks/sql/native/kernel"); require("node:module").createRequire(load.resolve("@databricks/sql"))("lz4-napi") }' \
    && node /checks/check-built-jobs.mjs \
    && node /checks/check-built-styles.mjs
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:3000/api/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", ".output/server/index.mjs"]
