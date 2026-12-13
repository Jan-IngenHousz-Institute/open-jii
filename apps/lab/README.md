# openJII Lab

Researchers use Lab to borrow instruments, review custody history, follow telemetry and manage seed collections. Approved JII and partner researchers share the equipment register. Everyone admitted to that register can see its directory and custody history. The Seeds gate has separate access rules.

Lab is a TanStack Start app in the [open-jii workspace](../../README.md). It serves its own routes and owns its PostgreSQL database and Drizzle migrations. See the [architecture decision](../docs/content/developers/design-decisions/lab-monorepo-adr.mdx).

## Run locally

From the repository root, use Node 26 and the pnpm version pinned in `package.json`.

```sh
nvm use 26
corepack enable
pnpm install --frozen-lockfile
pnpm build:packages
cp -n apps/lab/.env.example apps/lab/.env
chmod 600 apps/lab/.env
```

Generate a private random `BETTER_AUTH_SECRET` of at least 32 characters. Keep `BETTER_AUTH_URL=http://localhost:3100` and leave `LAB_ENVIRONMENT` unset. Configure at least one sign-in provider in the ignored file. Local development can discover complete provider settings when `AUTH_PROVIDERS` is blank.

- For GitHub, set the GitHub App client ID and secret. Register `http://localhost:3100/api/auth/callback/github` and grant read access to email addresses.
- For a local openJII instance, uncomment the API URL, login URL and cookie name in the example and supply its admin organization UUID. No OAuth client is needed for openJII. See [the environment contract](AGENTS.md#environment-contract).

Use a dedicated local PostgreSQL 16 database. The Lab Compose file binds port 5434 by default. If that port is in use, choose a free port for a separate Compose project and update `DATABASE_URL`. Keep the platform database separate.

```sh
pnpm --filter lab db:up
pnpm --filter lab db:migrate
pnpm --filter lab db:seed
pnpm --filter lab dev
```

`db:up` uses Podman Compose. With Docker, use `docker compose -f apps/lab/compose.yaml up -d`. Wait for Postgres before migrating. The optional local seed adds sample inventory and workflows without creating sign-in accounts or sessions. Never run it in a hosted environment.

Visit <http://localhost:3100>. **Open Lab** takes you to the private dashboard or sign-in. Current terms are required for private workflows. Pending, rejected and revoked accounts can see their own request at `/access`. Account rights remain available at `/account`.

## Shared UI

Lab imports components from `@repo/ui/components/*` and the shared theme in `src/styles.css`. Keep `@repo/ui` in `devDependencies`. Vite and Nitro compile its TypeScript source into the browser and server bundles. Moving it to `dependencies` makes `pnpm deploy --prod` copy unused chart, map and editor packages into the runtime image.

## Check a change

**Give each test run its own disposable PostgreSQL 16 cluster.** Run only one fixture provisioner per cluster. Tests create different databases, but `ALTER ROLE equipment_runtime` changes the same cluster-wide role. Two suites sharing a cluster can fail with `tuple concurrently updated`.

Export `TEST_DATABASE_URL` for a dedicated loopback cluster with database creation and role provisioning privileges. Never use a shared development or hosted database. Keep Vitest and Playwright sequential on that cluster, including across worktrees. The checks below run from the repository root.

```sh
: "${TEST_DATABASE_URL:?Set a private test cluster URL first}"
pnpm --filter lab check-types
pnpm --filter lab lint
pnpm --filter lab build
pnpm --filter lab test
pnpm --filter lab exec playwright install chromium
pnpm --filter lab test:a11y
```

The build checks that `pnpm --filter lab generate-routes` reproduces the Start route tree. Vitest tests sit beside their code. The shared harness lives in `src/testing/`. Built-response tests use `BUILT_SERVER_ORIGIN` for the local Nitro server. [Playwright](docs/accessibility.md) starts a separate server with a loopback HTTPS identity stub. Neither suite proves a live sign-in.

## Hosted sign-in

Set `NODE_ENV=production`, `LAB_ENVIRONMENT` and an explicit `AUTH_PROVIDERS` list. A public Lab origin requires both environment settings. Lab compares these values exactly, including spelling and trailing slashes.

| Setting                  | Dev                                       | Production                                |
| ------------------------ | ----------------------------------------- | ----------------------------------------- |
| `LAB_ENVIRONMENT`        | `dev`                                     | `prod`                                    |
| `BETTER_AUTH_URL`        | `https://lab.dev.openjii.org`             | `https://lab.openjii.org`                 |
| `OPENJII_AUTH_URL`       | `https://api.dev.openjii.org/api/v1/auth` | `https://api.openjii.org/api/v1/auth`     |
| `OPENJII_LOGIN_URL`      | `https://dev.openjii.org/login`           | `https://openjii.org/login`               |
| `OPENJII_SESSION_COOKIE` | `__Secure-better-auth.dev.session_token`  | `__Secure-better-auth.prod.session_token` |
| `OPENJII_ADMIN_ORG_ID`   | Dev organization UUID                     | Production organization UUID              |

Dev accepts only `AUTH_PROVIDERS=openjii`. Prod normally runs `github,openjii` and also supports `openjii` alone. GitHub-only backout with `AUTH_PROVIDERS=github` still requires every `OPENJII_*` value. Lab still validates the full hosted configuration.

`OPENJII_ADMIN_ORG_ID` controls live administration and creation-time admin promotion. `OPENJII_REQUIRED_ORG_ID` can name a different preapproval group. Leave it blank to keep ordinary new accounts pending. The Seeds gate selects a collection independently. Migration 0018 creates a collection owned by the production JII organization in every database, including dev.

Use the public organization IDs from the [workspace build action](../../.github/actions/opennext-build/action.yml). The pool closes idle connections after `DB_IDLE_TIMEOUT_SECONDS` (default 60). The first query after a pause may wait up to the 60-second connection timeout.

## Guides

See the [user guide](docs/user-guide.md) and [documentation index](docs/README.md).
