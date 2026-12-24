# Agent context

A router, not a snapshot. Commands and paths below are checked; architectural claims are not, so
verify them against the code.

## What lives where

| Path                   | What it is                                                                                                                   | Read first                                                          |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `apps/web`             | Platform UI. Auth-gated; talks to the backend through the shared contracts.                                                  | `apps/web/README.md`, `apps/web/TESTING.md`                         |
| `apps/backend`         | The API on `:3020`. Boots through a long `getOrThrow` config list.                                                           | `apps/backend/README.md`, `apps/backend/.env.example`               |
| `apps/mobile`          | Field companion. Android is the only published platform — USB serial and Bluetooth Classic rule out iOS for data collection. | `apps/mobile/CONTEXT.md` (domain glossary), `apps/mobile/README.md` |
| `apps/data`            | Databricks pipelines and notebooks. Separate Python toolchain, outside the pnpm dev loop.                                    | `apps/data/README.md`                                               |
| `apps/macro-sandbox`   | Sandboxed runtimes that execute user-authored macros.                                                                        | `apps/macro-sandbox/README.md`                                      |
| `apps/device-jobs-rig` | Stand-in for AWS IoT Jobs with virtual Ambytes, for running rollout code on a laptop. Never deployed.                        | `apps/device-jobs-rig/README.md`                                    |
| `apps/docs`            | The public documentation site.                                                                                               | `apps/docs/README.md`                                               |
| `apps/status`          | Public status page. Static export, hosted apart from the platform; reads data/status.json.                                   | `apps/status/README.md`                                             |
| `apps/tools`           | Standalone device utilities, e.g. the MultispeQ MQTT interface.                                                              | `apps/tools/multispeq_mqtt_interface/README.md`                     |

| Package                                                           | Owns                                                                |
| ----------------------------------------------------------------- | ------------------------------------------------------------------- |
| `packages/api`                                                    | The contract layer. API shapes live here; both sides import them.   |
| `packages/auth`                                                   | Sessions, email OTP, OAuth, passkeys, API keys.                     |
| `packages/database`                                               | Postgres and ClickHouse schemas and migrations, Postgres seeding.   |
| `packages/iot`                                                    | Device connectivity and payload handling.                           |
| `packages/mcp`                                                    | Tool metadata for openJII assistants.                               |
| `packages/theme`                                                  | Colours, fonts and radii, consumed from source.                     |
| `packages/ui`                                                     | Shared components, consumed from source.                            |
| `packages/cms`                                                    | Contentful client and generated types.                              |
| `packages/i18n` · `packages/analytics` · `packages/transactional` | Translations · logging and product analytics · transactional email. |

`tooling/*` holds shared eslint, tailwind, tsconfig and vitest config, plus release scripting and
the devkit (`tooling/devkit/README.md`: the local commands that need a credential).
`infrastructure/` is OpenTofu — change it only when that is explicitly the task.

## Running things locally

The platform UI is auth-gated, so a real check needs Postgres and the backend, not just the web app.

- After the user authorizes resetting local data, run `pnpm db:setup` to start Postgres,
  **reset** the local database, and apply migrations.
- `pnpm --filter database db:seed` — seeds the local user and development data.
- `pnpm local:login` — signs in the seed user with no browser and no email (it reads the OTP from
  Postgres) and writes the session to `.claude/session.header` for
  `curl -H @.claude/session.header`; the cookie never prints unless you pass `--print`.
- `pnpm dev:fb` — runs backend and web together.
- `pnpm e2e` — the browser end-to-end suite, against an already-running stack.
- `pnpm lint`, `pnpm test`, `pnpm typecheck`, `pnpm format:check` — validation.
- `pnpm --filter <pkg> exec vitest run <path inside the package>` runs one test file. Coverage
  runs only under `CI` or `COVERAGE=1`, so a single file does not trip the thresholds. In a fresh
  worktree run `pnpm build:packages` first, because a direct vitest call skips Turbo's builds.
- `pnpm linear:auth` stores your Linear key in the owner-only `tooling/devkit/.env`;
  `pnpm linear:query` and the other `linear:*` commands read it in process, so the key never enters
  a shell. `tooling/devkit/README.md` has the one-time setup a person follows.
- `pnpm posthog:auth` does the same for a PostHog key; `pnpm posthog:query` runs HogQL and
  `pnpm posthog:issues` lists, shows and triages error-tracking issues.
- `pnpm cost:read` prints a month's bill: AWS per account, read from the management account, and
  Databricks per workspace at list price. `tooling/devkit/README.md` says which logins it needs.
- `docs/agents/environments.md` covers dev and prod: URLs, signing in without a browser, the
  production rule and the dev API key recipe.

Copy `apps/backend/.env.example` to `apps/backend/.env` before first boot. It is generated and
boot-tested, and its comments mark the variables where a plausible dummy value is **worse** than
leaving the variable unset.

**Expect these to be dead locally**: anything reading the lakehouse (data tables, exports,
annotations), CMS-backed public pages, and every AWS-backed feature. The example env points them at
unreachable endpoints deliberately. Assert on page chrome, not on that data.

## Skills

Task guides live in `.agents/skills/<name>/SKILL.md`. They are plain markdown and tool-agnostic:
read the file when the situation matches. `.claude/skills/` holds symlinks to the same files so
Claude Code auto-discovers them, but the files under `.agents/` are the source. The symlink layer
assumes the team's supported macOS/Linux development environments. The shared hooks require Bash,
Git, and `jq`; a missing `jq` prints a warning and skips the hook.

| Skill                      | Read it when                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `openjii-local-stack`      | Preparing a local checkout, seeding, or getting a dev session cookie.                                         |
| `openjii-mobile-device`    | Getting a dev build onto a real Android phone, over cable or Wi-Fi.                                           |
| `openjii-mobile-control`   | Driving a connected phone to verify or reproduce mobile behaviour.                                            |
| `openjii-docs-update`      | A change alters what a user sees or does, so docs and screenshots follow.                                     |
| `openjii-prepare-release`  | Preparing or rehearsing a release, CMS notes, a mobile gate, or a Linear update.                              |
| `openjii-linear`           | Starting any Linear work, or touching an `OJD-####` ticket, the backlog or project status.                    |
| `openjii-work-design`      | A project needs designing or reworking, with milestones, tickets and plan pages.                              |
| `openjii-ticket-refine`    | One ticket needs writing, or rewriting so it can be picked up cold.                                           |
| `openjii-testing-criteria` | A PR is ready for review and the ticket needs its handoff sections for QA.                                    |
| `openjii-backlog-triage`   | Gate, label and state hygiene across many tickets, never their bodies.                                        |
| `openjii-daily-round`      | Once a day, or coming back after time away, and you need to know whether the platform needs a person.         |
| `openjii-triage`           | A Grafana alert, a report panel or a runbook points at a metric id and you need evidence rather than a guess. |
| `openjii-status-incident`  | Telling researchers about a problem or planned work on the public status page.                                |
| `unslop`                   | Writing or editing prose a human will read: docs, PR bodies, changelogs.                                      |

`unslop` comes from a third party rather than from this repo, so it does not open with
`Read AGENTS.md first` like the `openjii-*` guides do. It carries no repo-specific paths and needs
none. See `.agents/skills/ATTRIBUTION.md` for its licence and upstream commit.

## Working on mobile

`pnpm --filter mobile adb:reverse` is what lets a USB-cabled phone reach Metro and the local
backend. See the `openjii-mobile-device` skill for getting a build onto a phone, and
`openjii-mobile-control` for driving and testing one.

## Docs follow the feature

If a change alters what a user sees or does, `apps/docs/content` changes in the same PR, and any
screenshot showing the affected screen is re-captured rather than reused. The
`openjii-docs-update` skill covers where things live and the privacy rules on captures.

A `Stop` hook in `.claude/settings.json` gives Claude Code one reminder per session when the session
changes `apps/web` or `apps/mobile` and neither it nor the branch changes `apps/docs/content`. The
same script runs at session start and records what the checkout already held, so work that was there
before the session, committed or not, does not count. It is a nudge, not a gate, and it only reaches
Claude Code. Per-machine overrides belong in `.claude/settings.local.json`, which stays untracked.

## main is protected

GitHub's ruleset protects `main`: every change arrives through a PR with an approval and green
checks, and nobody, admins included, can bypass it. The local `PreToolUse` hook only guards work
in progress: it blocks `reset --hard`, `clean -f`, `checkout .` and `restore .` while the repo the
command targets is on `main`. Claude Code runs it from `.claude/settings.json` and Codex from
`.codex/hooks.json`, which Codex runs once you trust it through `/hooks`. On your own branches
nothing is restricted.

## Pull requests feed releases

Before opening or updating a PR, follow
[Pull request and release metadata](CONTRIBUTING.md#pull-request-and-release-metadata). That section
is the source of truth for PR titles, Linear issue relations, and exemptions.

A PR is ready for review only when its proposed title and body satisfy that contract and the
`Linear ref check` can pass. When handing work back without opening the PR, provide the exact title
and Linear relation lines the author should use.

## Agent skills

Configuration the vendored `mattpocock/skills` guides read. These files answer "where do issues
live" and "what should I read before exploring", so those skills do not have to guess.

### Issue tracker

Issues live in Linear (team `OJD`), which no longer syncs them to GitHub Issues. Projects are the
unit of design and tickets are granular work under a project. `Done` means live on production. See
`docs/agents/issue-tracker.md` for access, `docs/agents/ticket-standard.md` for the project and
ticket shapes, the gates and the prose bar, and `docs/agents/linear-taxonomy.md` for the labels. The
team runs no cycles and no estimation.

### Triage labels

The five canonical role names, used verbatim as Linear labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: root `CONTEXT.md`, which points at the public glossary, plus the ADRs under
`apps/docs/content/developers/design-decisions/`. `/domain-modeling` extends them when a term or
decision actually needs recording. See `docs/agents/domain.md`.

## Conventions

- Define API changes contracts-first in `packages/api`, then implement both sides against them.
- `@repo/api`, `@repo/analytics`, and `@repo/mcp` are consumed from build output, so rebuild workspace packages
  after changing them. Analytics types point at `src/` while runtime code points at `dist/`, so the
  IDE can look current while the running code is stale. `@repo/ui` and `@repo/theme` are consumed
  from source and need no rebuild.
- No barrel files. Import from the owning module's explicit path.
- Conventional commit subjects; keep each commit focused.
- Comments are rare here. Explain constraints the code cannot express, nothing else.
