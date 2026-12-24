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

### Device jobs on the local rig

`apps/device-jobs-rig` stands in for AWS IoT Jobs and the firmware bucket, with virtual Ambytes that
take the jobs. Its README says how to start it. The backend finds it through two settings, which
`.env.example` already sets:

| Setting                       | What goes there                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `AWS_IOT_JOBS_ENDPOINT`       | Creating, reading and cancelling jobs. Thing and certificate calls stay on AWS. |
| `AWS_FIRMWARE_STORE_ENDPOINT` | Writing a release's image, under `<family>/<tag>/<sha256>/<asset>`.             |

The backend sends the rig placeholder credentials and logs a warning at start for each setting it
finds. Leave both unset outside your own machine.

`AWS_IOT_JOBS_POLICY_NAME`, `AWS_IOT_JOBS_PRESIGN_ROLE_ARN` and `AWS_FIRMWARE_BUCKET` are required,
so a backend with an older `.env` refuses to start until you copy them from `.env.example`.

### Device maintenance

Every day at 04:00 UTC one copy of the backend runs the device maintenance steps. The first one
attaches the jobs policy to every active certificate that lacks it. `DEVICE_MAINTENANCE_MODE` decides
what a run does:

- `list`, the default, logs the device ids each step would change as `wouldChange` and changes
  nothing.
- `apply` logs the same list, makes the changes and logs the ids it changed as `changed`.

Read the list on an environment before you move it to `apply`. To add a step, write a class that
implements `DeviceMaintenanceStep` and add it to `DEVICE_MAINTENANCE_STEPS` in `iot.module.ts`.

### Scripts

```bash
pnpm --filter backend dev          # watch mode
pnpm --filter backend start        # run once
pnpm --filter backend start:prod   # production mode
pnpm --filter backend test         # unit tests
pnpm --filter backend test:watch   # tests in watch mode
```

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
