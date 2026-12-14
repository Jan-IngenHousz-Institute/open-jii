# Lab development

Start with the [workspace rules](../../AGENTS.md) and [Lab setup](README.md). Lab is a TanStack Start app with its own PostgreSQL database and Drizzle migrations. Keep server modules out of browser bundles. Node 26 loads scripts with explicit relative TypeScript extensions and erasable syntax.

## Checks

From the repository root, run `pnpm --filter lab intent list` before substantial changes. Load the relevant installed guide with `pnpm --filter lab intent load '<package>#<skill>'`. Check the installed types when a package has no guide. Keep credentials in an ignored owner-only environment file. Never log secrets or read another app's environment.

Follow the README to install dependencies and build shared packages. Run `pnpm --filter lab check-types`, `pnpm --filter lab lint` and `pnpm --filter lab build`. The build verifies Start route generation. Prefix colocated route tests with a hyphen so the router ignores them.

Set `TEST_DATABASE_URL` to a disposable local PostgreSQL 16 cluster before `pnpm --filter lab test`. Use **one fixture provisioner per cluster**. Even with separate databases, suites share `ALTER ROLE equipment_runtime` and can fail with `tuple concurrently updated`. Keep file parallelism off. Run `pnpm --filter lab test:a11y` after the build and unit suite, or give it a separate cluster. Keep demo seeds, fixtures and browser guards out of the shipped image.

## Identity and privacy

- Keep sign-in mandatory for private routes and server functions. Check access, current terms and permissions again on writes. Never add a test bypass. Register `tanstackStartCookies()` last.
- Use GitHub's native provider with minimal scopes and the immutable numeric subject. Validate the openJII session on the server and forward only the configured cookie. Never persist upstream tokens. Keep provider claims `input: false`. Leave generic and same-email linking disabled. Explicit account connections require proof of both identities.
- Keep the Lab session host-only, HttpOnly and SameSite=Lax at the root path. HTTPS uses the Secure cookie `__Secure-jii-assets.session_token`. Sign-out ends only the Lab session. Recheck that property before adding an OIDC provider with an end-session URL because sign-out can redirect using a body `callbackURL`.
- Better Auth 1.7.30 validates the in-code schema on every auth request and fails closed on a mismatch. Preserve the single conditional PostgreSQL upsert in `customStorage.consume`, state, PKCE, origin validation and Start CSRF checks.
- Nitro ignores forwarded host and protocol when deriving the request origin. With null Origin and same-origin Fetch Metadata on an internal HTTP hop, that HTTP origin fails the trusted HTTPS comparison. Reassess both checks before enabling proxy trust.
- Recheck openJII sessions after five minutes. Missing, revoked or changed subjects invalidate the Lab session. Outages can use at most sixty minutes from the last successful check. Never advance that timestamp on failure.
- Keep preapproval and verified admin promotion creation-only. Require the saved admin role and live membership of the configured admin organization for administration. Keep privileged writes and their audit records in the same transaction. Preserve the last-admin guard and separate pending, rejected and revoked access from application permissions.
- Use `@repo/analytics` and same-origin `/ingest`. Require acceptance for analytics identifiers and recordings. Run the replay masking test before enabling recording. Preserve the privacy command environment checks and dry-run defaults.

## Data and environment

Generate new migrations with `pnpm --filter lab db:generate` and inspect the SQL. Never edit applied migrations. Keep the owner and runtime roles separate. Bootstrap reference data independently from demo fixtures. Demo data must never grant sign-in.

Keep custody and kit changes under the transaction-scoped lock. Preserve append-only events, permanent asset tags, overlap constraints and exact serial formats. Count request roots once, excluding included children. Returns do not undo delivery. Keep CSV imports atomic and reject ambiguous input.

Use the [hosted sign-in contract](README.md#hosted-sign-in). Keep seed and instrument labels on the validated public origin and refuse cross-environment scans. For local checks use loopback origins and disabled delivery. Keep telemetry reads scoped to the supported fleet views. Never use live credentials in tests.
