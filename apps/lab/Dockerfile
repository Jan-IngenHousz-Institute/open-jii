FROM docker.io/oven/bun:1.3.10-alpine@sha256:32f1fcccb1523960b254c4f80973bee1a910d60be000a45c20c9129a1efcffee AS dependencies
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM docker.io/oven/bun:1.3.10-alpine@sha256:32f1fcccb1523960b254c4f80973bee1a910d60be000a45c20c9129a1efcffee AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY vite.config.ts tsconfig.json ./
COPY scripts/build-version.mjs scripts/generate-routes.mjs scripts/check-route-generation.mjs ./scripts/
COPY src ./src
COPY server ./server
COPY content ./content
COPY public ./public
COPY scripts/privacy.ts scripts/bootstrap.ts scripts/migrate.ts scripts/sync.ts ./scripts/
RUN bun build scripts/privacy.ts --target=bun --packages=external --outfile=/app/privacy.ts \
    && bun build scripts/bootstrap.ts --target=bun --packages=external --outfile=/app/bootstrap.ts \
    && bun build scripts/migrate.ts --target=bun --packages=external --outfile=/app/migrate.ts \
    && bun build scripts/sync.ts --target=bun --packages=external --outfile=/app/sync.ts
COPY scripts/restore-acceptance.ts ./scripts/restore-acceptance.ts
ARG BUILD_VERSION=dev
ARG BUILD_REVISION=unknown
RUN BUILD_VERSION="$BUILD_VERSION" BUILD_REVISION="$BUILD_REVISION" bun run build && test -s .output/public/brand/openjii.svg
RUN bun build scripts/restore-acceptance.ts --target=bun --packages=external --outfile=restore-acceptance.mjs
RUN mkdir -p /app/certs && bun -e "const r = await fetch('https://truststore.pki.rds.amazonaws.com/eu-central-1/eu-central-1-bundle.pem'); if (!r.ok) throw new Error('RDS CA download failed'); await Bun.write('/app/certs/eu-central-1-bundle.pem', await r.arrayBuffer());"

FROM docker.io/library/node:24-alpine@sha256:8a32c8cf649a49915a66e81e7a609223c708d0adabf288ee3f4077d765542f85 AS runtime
RUN apk upgrade --no-cache && apk add --no-cache ca-certificates
COPY --from=build /app/certs /app/certs
COPY --from=dependencies /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY --from=dependencies --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.output ./.output
COPY --from=build --chown=node:node /app/restore-acceptance.mjs ./restore-acceptance.mjs
COPY --chown=node:node package.json bun.lock ./
COPY --from=build --chown=node:node /app/migrate.ts /app/bootstrap.ts /app/privacy.ts /app/sync.ts ./scripts/
COPY --chown=node:node drizzle ./drizzle
COPY scripts/check-built-styles.mjs ./scripts/
RUN NODE_ENV=production bun scripts/bootstrap.ts --check \
    && NODE_ENV=production bun scripts/migrate.ts --check \
    && bun -e 'const child = Bun.spawnSync({cmd:["bun","scripts/sync.ts","--window-days=90"],env:{...process.env,NODE_ENV:"production",TELEMETRY_SOURCE:"disabled"},stdout:"pipe",stderr:"pipe"}); if(child.exitCode!==1 || JSON.parse(new TextDecoder().decode(child.stdout)).status!=="disabled") throw new Error("Packaged sync CLI disabled smoke failed")' \
    && node scripts/check-built-styles.mjs && rm scripts/check-built-styles.mjs
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DB_TLS_CA_FILE=/app/certs/eu-central-1-bundle.pem
ARG BUILD_VERSION=dev
ARG BUILD_REVISION=unknown
LABEL org.opencontainers.image.version=$BUILD_VERSION org.opencontainers.image.revision=$BUILD_REVISION
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s CMD node -e "fetch('http://127.0.0.1:3000/api/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", ".output/server/index.mjs"]
