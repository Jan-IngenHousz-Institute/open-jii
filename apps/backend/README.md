# openJII Backend

The openJII API — a [NestJS](https://nestjs.com) application exposing a contract-first [oRPC](https://orpc.unnoq.com) API consumed by the web and mobile apps.

## Architecture

- **API contract** — endpoints are defined in `@repo/api` (oRPC + Zod) and implemented here with `@orpc/nest`. The OpenAPI spec is generated from the same contract and rendered in the docs site's API reference.
- **Auth** — [Better Auth](https://better-auth.com) via `@repo/auth` (email OTP sign-in, sessions, organizations, API keys, passkeys, optional OAuth providers).
- **Database** — Postgres with Drizzle ORM; schema and migrations live in `@repo/database`.
- **AWS integrations** — IoT Core (device provisioning and MQTT), S3 (uploads and exports), Lambda (macro-sandbox execution), Cognito, and Location.
- **Analytics & email** — PostHog via `@repo/analytics`, transactional email via `@repo/transactional`.

## Development

Run from the repo root:

```bash
pnpm db:setup              # first-time DB setup (destructive: resets local data)
pnpm dev:fb                # backend + web together
# or just this app:
pnpm --filter backend dev
```

The OAuth resource derived from `NEXT_PUBLIC_API_URL` requires HTTPS or a loopback HTTP address.
For local Android testing, keep the backend URL on localhost and run `pnpm --filter mobile adb:reverse`.

### Token signing key

The backend signs the tokens it issues to connected apps with an RS256 key from the `jwks` table,
whose private half is encrypted with `AUTH_SECRET`, and creates the key with the first token. If
token requests fail with "Failed to decrypt private key" after `AUTH_SECRET` changed, or the local
database holds a key of another type, remove the stored key; the backend creates a new RS256 key
with the next token, or one per request when several arrive at once, and publishes each:

```bash
psql "$DATABASE_URL" -c 'DELETE FROM jwks;'
```

If the endpoint cannot load a token's signing key, it returns a retryable HTTP 500.
That token can still receive the same error for up to 30 seconds after the key store
returns, while the endpoint waits to retry the lookup. Tokens the endpoint can
identify as expired or invalid receive a 401 challenge.

### Scripts

```bash
pnpm --filter backend dev          # watch mode
pnpm --filter backend start        # run once
pnpm --filter backend start:prod   # production mode
pnpm --filter backend test         # unit tests
pnpm --filter backend test:watch   # tests in watch mode
```

### Uploaded images

The backend re-encodes uploaded images and keeps them in an S3 bucket behind a CDN. Locally an
S3-compatible container ([S3Mock](https://github.com/adobe/S3Mock)) stands in for the bucket, on
port 9005 and with no AWS account:

```bash
pnpm --filter backend images:up      # start it, with the bucket created
pnpm --filter backend images:down    # stop it; stored images are kept in a volume
```

The three image settings in `.env.example` point at it. Images load straight from the container, so
a deleted one is gone at once. Without the settings the backend starts with the image store off.

Set `IMAGES_SELF_CHECK_ENABLED=true` to have the backend store, load and delete a small test image
once at start, then clear the folder it used. It logs each step, and a failure never stops the
backend.

### Docker

The backend ships as a container; helper scripts are available in this package:

```bash
pnpm --filter backend docker:build
pnpm --filter backend docker:up
pnpm --filter backend docker:logs
pnpm --filter backend docker:down
```

### Check the MCP endpoint

The endpoint checks the route and feature flag, then authenticates the bearer
credential and checks its scope before reading the body. An unusable credential
gets a 401 challenge. The SDK reads authenticated request bodies up to 4 MiB.

Start two local backend processes on different ports with the same seeded Postgres
database, auth secret, and canonical `NEXT_PUBLIC_API_URL`. Start the web app with
that API address. For the enabled check, point `POSTHOG_HOST` at a local stub and
use a test `POSTHOG_KEY` other than the example's `phc_0000`. Have the stub return
an enabled `flags["external-agent-access"]` for the backend's `ENVIRONMENT_PREFIX`.
The example sets it to `dev`. The backend uses `local` when the variable is unset.

Export `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_BASE_URL`, and `MCP_SECOND_ORIGIN` for
the three running processes. Set `EMAIL_BASE_URL` on both backends to the
web address so they return local item links. Set `DATABASE_URL` and `AUTH_SECRET`
to match the local backend. Use a throwaway database. The check adds a temporary
OAuth client and uses one-time email codes for the seed accounts.

```bash
pnpm --filter backend mcp:check
```

For the disabled case, restart the primary backend with the example
`POSTHOG_KEY` and run `pnpm --filter backend mcp:check --flag-off`.

### Check a desktop client on DEV

Follow [Connect an assistant](../docs/content/guide/get-started/connect-an-assistant.mdx)
in an empty client profile with a DEV test account. Use `openjii-dev` as the
server name throughout and `https://api.dev.openjii.org/mcp` as the endpoint.
Keep the local database checks above off DEV.

Test Codex and Claude Code separately in a signed-out browser. An empty client
profile can still open a browser that is already signed in. The DEV checks
for #2723 stopped at the sign-in form or used an existing browser session.
They left the transition from sign-in to consent unverified.

1. Use a fresh browser profile and a DEV test account that has yet to
   approve the client. Start the connection from the desktop client.
   Confirm the browser shows the openJII sign-in form.
2. Complete sign-in in that browser. Repeat from a clean start for an email
   code, a passkey, GitHub and ORCID where available. For social sign-in,
   follow the provider redirect back to openJII.
3. Check that consent names the expected client and local return address.
   Approve basic reads only. Confirm the browser returns to the desktop
   client and the client lists the MCP tools without calling one.
4. Record the client version, method and last completed step. Mark unavailable
   methods or a skipped sign-in or consent screen as unverified. Keep codes,
   tokens and sign-in URLs out of the report. Disconnect only the test connection.

The offline tests in `packages/auth/src/clients/client.web-oauth.test.ts`
check how the web client sends the signed request and follows redirects with
mock responses. They cannot verify the deployed sign-in flow.

Basic access uses `openjii:read`. For a separate API test, the client must
request `openjii:api:read` alongside basic access. Changes also require
`openjii:write` and `openjii:api:write`, with writes enabled on DEV. The tester
must approve the corresponding options in openJII. If a required option is
missing, record that test as blocked.

To verify the deployed dev edge, use an access token from an app already approved
for a dev test account. Pass it in `MCP_DEV_ACCESS_TOKEN` and run
`pnpm --filter backend mcp:check --dev-edge`. This checks the 401 and uses
`who_am_i` with both MCP revisions through the dev CloudFront distribution.

## Documentation

- [API reference](https://docs.openjii.org/api) — generated REST and MQTT documentation
- [Architecture docs](https://docs.openjii.org/developers) — data ingestion, medallion layers, design decisions
