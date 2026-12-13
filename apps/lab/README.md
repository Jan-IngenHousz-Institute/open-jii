# openJII Lab

openJII Lab is where researchers borrow and return the Jan IngenHousz Institute's field instruments, and see which ones are sending data to openJII.

The register is shared by approved JII and partner researchers. Every admitted member can read the directory and custody history. It has no organisation-level data isolation.

## Hosted sign-in

Set `NODE_ENV=production` and `LAB_ENVIRONMENT=dev` or `prod` together. Leave `LAB_ENVIRONMENT` unset locally. Lab checks the exact Lab, API and login URLs, upstream session cookie name and admin organization ID for the selected environment.

Dev accepts only `AUTH_PROVIDERS=openjii`. Prod normally runs `github,openjii` and also supports `openjii` alone. GitHub-only backout with `AUTH_PROVIDERS=github` still requires every `OPENJII_*` value. Lab still validates the full hosted configuration.

`OPENJII_ADMIN_ORG_ID` controls live administration and creation-time admin promotion. `OPENJII_REQUIRED_ORG_ID` can name a different preapproval group. Leave it blank to keep ordinary new accounts pending. The Seeds gate selects a collection independently. Migration 0018 creates a collection owned by the production JII organization in every database, including dev.

## Run locally

Use Bun 1.3.10 and a local Postgres 16 instance. Podman Compose supplies Postgres on port 5433.

```sh
bun install --frozen-lockfile
cp .env.example .env
chmod 600 .env
```

Set a random `BETTER_AUTH_SECRET` of at least 32 characters, `BETTER_AUTH_URL=http://localhost:3100` and real credentials for at least one selected login provider. GitHub needs a GitHub App Client ID and client secret; numeric IDs optionally preapprove creation. openJII uses its existing session, with `OPENJII_AUTH_URL`, `OPENJII_SESSION_COOKIE` and `OPENJII_LOGIN_URL`; no OAuth client credentials are needed. Uncomment the local settings in `.env.example` only when testing against your own local openJII instance. Keep credentials out of git and command output.

```sh
bun run db:up
bun run db:migrate
bun run db:seed
bun run dev
```

Open <http://localhost:3100>. Everyone sees the public product page at `/`. Choose **Open Lab** to enter `/dashboard`. Signed-in visitors to `/login` continue to their requested page or the dashboard. Current terms are required before the overview or access-request screen; `/account` rights remain available before acceptance. Approved members then see their overview, while pending, rejected and revoked identities go to `/access`. The demo seed creates inventory and workflows, but no passwords or sign-in accounts. Use it only locally. Production runs `bun run db:bootstrap` after migrations and before startup. It inserts reference types and evaluates one-time access-upgrade markers under the current preapproval policy, preserving roles/bans and saved membership decisions.

## Check a change

```sh
bun run lint
bun run typecheck
bun run test
bun run build
```

`bun run generate-routes` regenerates the route tree through the Start/Vite plugin without bundling. The build checks that this command leaves its generated route tree unchanged, including Start’s type registration.

Tests sit beside the code they cover; the shared harness and fixtures are in `src/testing/`, and Playwright accessibility checks are in `e2e/`. Tests create and dispose uniquely named databases on local Postgres. `TEST_DATABASE_URL` may point only at an authorised disposable test server with CREATE DATABASE permission. Never use the live service database.

Use the public organization IDs from the [workspace build action](../../.github/actions/opennext-build/action.yml). The pool closes idle connections after `DB_IDLE_TIMEOUT_SECONDS` (default 60). The first query after a pause may wait up to the 60-second connection timeout.

## Guides

See the [user guide](docs/user-guide.md) and [documentation index](docs/README.md).
