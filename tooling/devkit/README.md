# @repo/devkit

Local development commands that need a credential, written so the credential never reaches a
command line, a shell history, or an agent's context. Each command resolves what it needs in its
own process and hands back a file or a result, not a secret.

Run them from the repo root through the aliases in the root `package.json`. Run the `*:auth`
commands in the main checkout: every worktree finds a key stored there, while a key stored in a
linked worktree serves only that worktree.

| Command                                   | What it does                                                |
| ----------------------------------------- | ----------------------------------------------------------- |
| `pnpm local:login`                        | Signs in the seed user and writes a session header file     |
| `pnpm linear:auth`                        | Stores your Linear key in `tooling/devkit/.env`             |
| `pnpm linear:query`                       | Runs one GraphQL document against Linear                    |
| `pnpm linear:check`                       | Checks a ticket draft against the ticket standard           |
| `pnpm linear:create`                      | Creates the tickets in a draft, with comments and links     |
| `pnpm linear:milestones`                  | Creates, renames and orders a project's milestones          |
| `pnpm linear:document`                    | Publishes a project document from a Markdown file           |
| `pnpm linear:upload`                      | Uploads a file to Linear and prints its asset URL           |
| `pnpm linear:resources`                   | Adds outside links to a project's Resources                 |
| `pnpm linear:view`                        | Creates a project's shared ticket view and its document     |
| `pnpm linear:taxonomy`                    | Plans and applies the `OJD` label taxonomy                  |
| `pnpm linear:apply`                       | Applies a reviewed per-ticket change file in batches        |
| `pnpm posthog:auth`                       | Stores your PostHog key in `tooling/devkit/.env`            |
| `pnpm posthog:query`                      | Runs one HogQL query against the openJII project            |
| `pnpm posthog:issues`                     | Lists, shows and triages open error-tracking issues         |
| `pnpm grafana:auth`                       | Stores your Grafana token for the daily round               |
| `pnpm grafana:get`                        | Reads one path of a Grafana workspace's API                 |
| `pnpm round:read`                         | Writes the daily round's reading of one environment         |
| `pnpm cost:read`                          | Prints a month's bill per AWS account and workspace         |
| `pnpm cms:models`                         | Diffs, pulls and applies Contentful content types           |
| `pnpm cms:lab-navigation`                 | Adds the openJII Lab link to the public navbar and footer   |
| `pnpm status:fixtures`                    | Serves a sample status file to the status page's dev server |
| `pnpm status:incident`                    | Drafts, previews and publishes status page incidents        |
| `pnpm --filter @repo/devkit env:generate` | Regenerates the `.env.example` files from the manifest      |

## Linear access

Optional, and only for maintainers with a Linear seat. It lets you and your agent work `OJD`
tickets: look one up, refine it, write the testing criteria before review, sweep the backlog. The
repo works without it, and the `linear:*` commands say so rather than guessing.

Mint a personal key at [Security and access](https://linear.app/settings/account/security). Give
it the **Read** and **Write** scopes and restrict it to team **OJD**; do not create a full-access
key. Linear also offers narrower scopes such as `issues:create`. A key minted that way creates
tickets fine and then fails its first comment with `Invalid scope: write or comments:create
required`, so if you go narrower than Write, include `comments:create` as well.

Copy the key, then pipe it in so it is never typed or echoed:

```bash
pbpaste | pnpm linear:auth
```

It lands in `tooling/devkit/.env`, owner-only and gitignored, the same way each app owns its own
`.env`. The command checks the key against Linear before storing anything and prints whose it is,
never the key. To rotate, regenerate it in Linear and run this again.

The commands look for the key in the shell, then in this checkout's `tooling/devkit/.env`, then in
the main worktree's, so running `linear:auth` once in the main checkout serves every worktree. A
refusal names each path it tried. Confirm it works:

```bash
pnpm linear:query --query '{ viewer { name } }'
```

The key is yours, not the team's. Everything it writes is attributed to you, so never share it,
never paste it into a ticket, a PR or a chat, and never put it in a command line.

`pnpm linear:query` takes `--query '<document>'` or `--file <path.graphql>`, plus
`--variables '<json>'`. Pass `--output <file>` to write the JSON to a file instead of stdout; pnpm
prints its own lines around stdout, so anything that parses the result should read the file. The
command refuses any `*Delete` or `*Archive` mutation unless you pass `--allow-destructive`,
refuses to select a webhook's `secret`, and appends every mutation to `.claude/linear-writes.log`.
Each log line names the agent session (`CLAUDE_CODE_SESSION_ID`, or `shell`) and the checkout that
wrote it, and marks destructive mutations, so a key shared by several sessions still answers who
did what. Linear itself only ever sees the key's owner.

What to write into a ticket, which labels exist, and the skills that do the writing are in
`AGENTS.md` and `docs/agents/`.

## PostHog access

Optional, for maintainers who triage errors. PostHog's error tracking holds every exception the
web app, the phone app and the backend report, grouped into issues. Mint a personal API key under
Settings, Personal API keys, restricted to the openJII project, with Query read and Error tracking
read and write. Then pipe it in the same way:

```bash
pbpaste | pnpm posthog:auth                        # macOS
xclip -selection clipboard -o | pnpm posthog:auth  # Linux, with xclip installed
```

It lands beside the Linear key in `tooling/devkit/.env` and is found the same way.

- `pnpm posthog:query --query '<hogql>'` (or `--file <path.sql>`, `--output <file>`) runs one
  HogQL query against the project.
- `pnpm posthog:issues list` writes every open issue, with its service, environment, app version,
  events and users over the last 90 days (`--days N`), to `.claude/posthog/issues-review.json`.
  Set each entry's `decision` to `keep`, `resolve`, `suppress` or `ticket`.
- `pnpm posthog:issues show <issue-id>` prints one issue with its latest exception and top frames,
  and nothing about the person who hit it.
- `pnpm posthog:issues apply` prints what the review file would change; `--confirm` applies the
  status changes. Tickets are only listed, for the ticket skills to write. Every status change is
  appended to `.claude/posthog-writes.log`.

## Grafana access, for the daily round

The daily round reads each environment's Grafana with a token for `daily-round`, a Viewer service
account the grafana workspace module creates. You mint the token yourself with the AWS CLI and pipe
it straight into the devkit, so it never reaches your terminal; an agent never mints one. From the
main checkout, signed in to AWS, for prod (swap `prod` for `dev` throughout for dev):

```bash
WORKSPACE=$(aws grafana list-workspaces --profile openjii-prod \
  --query "workspaces[?starts_with(name, 'prod-')].id" --output text)
ACCOUNT=$(aws grafana list-workspace-service-accounts --profile openjii-prod \
  --workspace-id "$WORKSPACE" --query "serviceAccounts[?name=='daily-round'].id" --output text)
aws grafana create-workspace-service-account-token --profile openjii-prod \
  --workspace-id "$WORKSPACE" --service-account-id "$ACCOUNT" \
  --name "round-$USER-$(date +%Y%m%d%H%M)" --seconds-to-live 2592000 \
  --query serviceAccountToken.key --output text \
  | pnpm grafana:auth prod --workspace "$WORKSPACE"
```

`grafana:auth` checks that the token can read the alert rules, then stores it with the workspace's
address in `tooling/devkit/.env`. A token lives 30 days at most. When it expires, the round's
commands refuse it and say to mint a new one; the old one needs no cleanup.

The commands above use the AWS profiles `openjii-prod` and `openjii-dev`. Give both one
`sso-session`, so that a single sign-in covers both environments:

```ini
[sso-session openjii]
sso_start_url = <the AWS access portal URL>
sso_region = <the portal's region>
sso_registration_scopes = sso:account:access

[profile openjii-prod]
sso_session = openjii
sso_account_id = <the prod account id>
sso_role_name = <your role>
region = eu-central-1

[profile openjii-dev]
sso_session = openjii
sso_account_id = <the dev account id>
sso_role_name = <your role>
region = eu-central-1
```

```bash
aws sso login --sso-session openjii
```

- `pnpm round:read <prod|dev>` writes `.claude/round/<env>.json`: every alert rule's state, what
  fired, continued or cleared over the window, the state changes Grafana recorded, and the daily
  report's open panels read over the same window, plus a list of what it could not read. The window
  is the last day, or back to Friday on a Monday; `--since <date>` covers a longer gap, and
  `--panels 89,91` reads those panels instead, collapsed or not.
- `pnpm grafana:get <prod|dev> /api/<path>` (`--output <file>`) reads one path of the workspace's
  API. The client sends the token only to that workspace's `/api/`, and only to read.

## Writing tickets from a draft

A draft is one Markdown file holding one or more tickets. `pnpm linear:check` runs the mechanical
half of the ticket standard on it, and `pnpm linear:create` creates what it holds.
`.claude/tickets/` is gitignored and a good place to keep drafts.

```markdown
---
project: Platform home and research discovery
team: OJD
state: Backlog
---

# Researcher can sort any resource list by up to two columns

labels: Feature, Fullstack
blocks: 2, OJD-1500
milestone: 1. Researchers can find a resource
link: Sorting in TanStack Table | https://tanstack.com/table/latest/docs/guide/sorting

## User story

**WHO:** A researcher browsing any of the five resource lists.

...

## Testing criteria

<!-- comment -->

Suggested implementation. Add a shared `sort` input in `shared/listing.ts`; {{2}} adds the facets.

# Researcher can filter any resource list and share the filtered view

labels: Feature, Fullstack

## User story

...
```

The front matter names the project (required to create), the team (default `OJD`) and the state
(default `Backlog`). A quoted value reads the same as an unquoted one. Each level-one heading
starts a ticket. Between it and the first level-two heading a ticket may carry these lines:

| Line          | What it does                                                                                |
| ------------- | ------------------------------------------------------------------------------------------- |
| `labels:`     | The labels, by name. They must exist in the workspace                                       |
| `milestone:`  | The project milestone, by name. `pnpm linear:milestones` creates them first                 |
| `state:`      | This ticket's state, overriding the front matter. An update moves state only when it is set |
| `blocks:`     | Tickets this one blocks, by draft number or existing identifier, as in `2, OJD-1500`        |
| `blocked-by:` | Tickets that block this one, in the same form                                               |
| `related:`    | Tickets this one relates to, in the same form                                               |
| `link:`       | One link per line, as `link: <title> \| <https url>`, attached to the ticket as its links   |

Everything after `<!-- comment -->` is posted as a comment once the ticket exists, which is where
the "where to start" pointers go. `{{2}}` anywhere in a body or comment becomes the second
ticket's identifier. It reaches only tickets in the same draft, so keep one project in one draft,
or apply the first draft and use real identifiers in the second.

```bash
pnpm linear:check .claude/tickets/home.md            # sentences, shape, budget, bullets, dashes, title, gate
pnpm linear:create .claude/tickets/home.md           # dry run: resolves names, prints the plan
pnpm linear:create .claude/tickets/home.md --apply   # creates, then references, comments, relations
```

The check is the mechanical half of `docs/agents/ticket-standard.md`. Its first concern is that
the ticket is written in sentences: every bullet and every WHO, WHAT and WHY line must end as one,
and a bullet chained with semicolons fails. It cannot judge grammar, so a fragment that ends in a
full stop still needs a reader; the check exists to stop the obvious telegraphic draft, not to
replace the person who reads the body before it is written.

`linear:create` refuses a draft that fails the check, resolves team, project, state, milestone and
labels by name, and records every step in `<draft>.created.json` next to the draft. A run that
stops halfway resumes from that file instead of creating anything twice. A relative path, here and
on every other command, is taken from the repo root.

A ticket headed by an identifier is an update. It changes the title, the body and the listed
labels. A ticket listed in a draft belongs to the draft's project, so one that sits in another
project moves into it. State and milestone change only when the ticket's own lines name a different
one. `--sync-labels` also removes the labels the draft does not list, except the `WBSO` and
`wayfinder:` series. The dry run reads the live ticket and prints what each update would do, such
as `drops research; state Ready to Backlog; moves from "Old project"`, so read it before applying.
The comment after the marker edits the viewer's own comment whose first line matches, and posts a
new one otherwise, so a "where to start" comment is edited in place. Relations are compared by
issue, so one the draft names from both ends, or one Linear already has, is created once; an update
never removes a relation.
Links are attached once each: a URL the ticket already carries is skipped, and a run with more than
20 links spaces them about three seconds apart, because Linear refused faster bursts in practice.

The check does not count screens, link targets or URLs against a budget, so a draft passes the same
with a local image path as with the uploaded URL. It fails an open question or "confirm" inside the
acceptance criteria, a ticket named by position, and a phrase that points at a conversation the
reader was not in, such as "as discussed". It reads a wrapped bullet as one bullet, and adds a
non-failing `note` when a `Web`, `Mobile` or `Fullstack` ticket embeds no screen.

## Project resources

A project carries its design and its grounding as Linear documents on the project itself. Four of
them are the standard set, a fifth `<Project>: catalogue` holds every item when the project
delivers a list, and the two plan pages are linked from the index once they are uploaded:

| Document                              | What it holds                                                                   |
| ------------------------------------- | ------------------------------------------------------------------------------- |
| `<Project>: implementation deep dive` | How the area works today, written against a named commit, with mermaid diagrams |
| `<Project>: screen sketches`          | Every ticket's screens, captured from a scaffold or drawn, on one uploaded page |
| `<Project>: live ticket view`         | A pointer to the project's shared ticket view                                   |
| `<Project>: artifact index`           | The short front page that links the three above and the project                 |

A resource complements the project and its tickets. A page that restates the deliverables or
copies the ticket list is not a resource, because a reader already has both one click away. What
belongs here is what Linear cannot hold: how a request flows through the code, what each contract
change is, where each ticket cuts in, and what an undesigned screen should show.

`pnpm linear:document` publishes one. It finds the project by name, updates the document that
already carries the title or creates it, and refuses to write until the prose rules pass and every
mermaid block parses. A diagram Linear cannot render is a red error box in place of the picture,
so the check runs the real mermaid parser rather than a guess at its grammar:

```bash
pnpm linear:document .claude/drafts/deep-dive.md \
  --project "Platform home and research discovery" \
  --title "Platform home: implementation deep dive"          # dry run
pnpm linear:document .claude/drafts/deep-dive.md --project "..." --title "..." --apply
```

`pnpm linear:upload` puts a file in Linear's own asset store and prints the URL a document links
to. Anyone signed in to the workspace can open it, and a request without a Linear session gets a
401, so it is not a public link. Without `--apply` it only names the file, its
type and its size. An upload cannot be deleted, so apply only to the final version. The media type
comes from the extension, or from `--type`:

```bash
pnpm linear:upload .claude/drafts/sketches.html                     # dry run
pnpm linear:upload .claude/drafts/sketches.html --apply
pnpm linear:upload design/canvas.bin --type application/octet-stream --apply
```

`pnpm linear:resources` puts outside links on a project's Resources: the uploaded plan pages, and
the official documentation and related pages the design relies on. The file is one markdown link
per bullet. A link is matched by its URL, so relabelling one updates it, and links the file does
not name are left alone:

```markdown
---
project: Notifications
---

- [Notifications: Linear change plan](https://uploads.linear.app/...)
- [Email sending quotas](https://docs.aws.amazon.com/ses/latest/dg/quotas.html)
```

```bash
pnpm linear:resources .claude/drafts/resources.md           # dry run
pnpm linear:resources .claude/drafts/resources.md --apply
```

`pnpm linear:view` creates the project's shared ticket view, filtered to that project, and the
document that points at it. It reuses a view that already carries the project's name:

```bash
pnpm linear:view --project "Platform home and research discovery"           # dry run
pnpm linear:view --project "Platform home and research discovery" --apply
```

`pnpm linear:milestones` writes a project's milestones from a file. A milestone is a `#` heading
numbered in its name, with an optional `was:` line to rename an existing one, and one sentence on
why it comes before the next:

```markdown
---
project: Notifications
---

# 1. Members see what happened to their work

was: Phase one
Nothing else can be tested without the feed, so it comes first.

# 2. Members choose what reaches them

Preferences need the feed to exist, so they follow it.
```

```bash
pnpm linear:milestones .claude/drafts/milestones.md           # dry run
pnpm linear:milestones .claude/drafts/milestones.md --apply
```

It refuses a name that does not start with its position, a missing or multi-sentence reason, and a
dash. It spaces the order by 1,000, since Linear has been seen rewriting close positions, reads the
order back after writing and exits non-zero if Linear changed it, and lists milestones the file does
not mention as left alone. It never deletes one.

Bookkeeping belongs in one of these documents or nowhere. Linear's project updates are the
status post the team reads in its feed, so an inventory or a migration note posted there reaches
nine people as news. Put it in a document instead.

## Contentful content models

`packages/cms/content-models/*.json` holds the content types the repo depends on, and
`pnpm cms:models` keeps a Contentful environment in step with them. It reads `CONTENTFUL_SPACE_ID`,
`CONTENTFUL_SPACE_ENVIRONMENT` and `CONTENTFUL_MANAGEMENT_TOKEN` (or `CMA`) from the shell, then
this checkout's `tooling/devkit/.env`, then the main checkout's, as the keys above are found. The
environment has no default, so a run always names the one it touches.

```bash
pnpm cms:models preflight                                  # which settings are present, as booleans
pnpm cms:models diff [id ...] [--json]                     # file against live, every model by default
pnpm cms:models pull <id> [--force]                        # write a live type into the repo for review
pnpm cms:models apply <id> --expected-version <n> --dry-run
pnpm cms:models apply <id> --expected-version <n> --environment <name>
```

`diff` shows, for each model, whether it is missing live, which fields differ and how, the display
field, the live version and whether that version is published. `apply` refuses unless the live
version is the one you reviewed (0 for a type that does not exist yet), saves the type from the file,
activates it, and then gives every Date field the date and time with time zone widget. It refuses a
type that links to a type missing live, so `statusUpdate` goes before `statusIncident`, and a file
that would drop a live field. `pull` refuses to overwrite a file without `--force`; it is how a
type that was built in the Contentful UI, such as `componentAlert`, comes into the repo as a
reviewed change.

A live type can hold keys the repo format cannot express, such as a field's `defaultValue` or the
type's `metadata`. `apply` sends them back unchanged so a save never drops them, and `diff` and
`--dry-run` list them as kept from the live type. If the editor interface step fails after the type
was saved and activated, the error says so, and running `apply` again with the live version it names
repeats only that step.

`apply` writes, so it needs `--environment <name>`, which must equal `CONTENTFUL_SPACE_ENVIRONMENT`.
It refuses otherwise, so a write never lands in an environment nobody named. `--dry-run` reads the
live type and writes nothing, so it needs credentials but no `--environment`. It prints the content
type's request bodies as they would be sent, and of the editor interface only the Date controls
`apply` would set. `apply` reads the live editor interface when it runs and merges them into it,
keeping its other controls, sidebar and help text.

## The openJII Lab link in the public navigation

The public navbar shows the published footer entry's `navigationButtons`, and the footer menu shows
its `menuButtons`. `pnpm cms:lab-navigation` adds one `componentButton`, labelled openJII Lab and
pointing at `https://lab.openjii.org`, to both lists. It reads the same Contentful settings as
`pnpm cms:models`.

```bash
pnpm cms:lab-navigation preflight                     # which settings are present, as booleans
pnpm cms:lab-navigation inspect                       # the footer entries, with their versions
pnpm cms:lab-navigation inspect --footer-id <id>      # what apply would change, read only
pnpm cms:lab-navigation apply --footer-id <id> --footer-version <n> --environment <name>
```

`inspect` refuses a footer that is unpublished, archived or has unpublished edits, because publishing
it would also publish someone else's draft. It reuses a published button pointing at Lab only if
it has no pending edits and its label is `openJII Lab` in every configured locale. If a label is
missing or different, ask the content owner to correct it and republish the button. If more than
one button points at Lab, resolve the duplicate in Contentful first.

`apply` writes only when the footer is still at the version you reviewed and the named environment
matches the configured one. It creates and publishes the button if needed, appends it to the lists
that lack it and publishes the footer. A second run changes nothing. Every write lands in
`.claude/contentful-writes.log`.

If `apply` stops partway through, check the entries in the same Contentful environment.

- If the Lab button is still a draft, fix any validation errors and publish it. The draft blocks
  another run.
- If the button is live but the footer failed to publish, keep the button. Publish the footer only
  if the pending changes are the Lab links you reviewed. If you see other edits, ask the editor
  to resolve them first.

Run `inspect --footer-id <id>` again. If links are still missing, review the new plan and retry
`apply` with the current footer version. It reuses the published button.

## A local session without a browser

```bash
pnpm local:login
```

Signs in the seeded user by reading the one-time code straight from your local Postgres, then
writes the session to `.claude/session.header` with owner-only permissions. Use it without reading
it:

```bash
curl -H @.claude/session.header http://127.0.0.1:3020/api/v1/experiments
```

Pass `--email` for a different seeded account, or `--print` to put the cookie on stdout instead.
Reading sign-in codes only works against a local database; the command refuses any host that is not
loopback, which is the same guard the end-to-end fixtures use.

## Replaying lost ingest, for maintainers

```bash
pnpm ingest:replay <dev|prod> --from <UTC time> --to <UTC time> --warehouse <warehouse id>
```

Reads the messages the broker accepted in a window from the raw archive, or with `--source errors`
those a rule action failed to deliver, asks bronze which already landed, and with `--apply` sends the
rest back to the ingest stream. Without `--apply` it only reads. It uses your `openjii-<env>` AWS
profile and the Databricks profile named after the environment; `--aws-profile` and
`--databricks-profile` pick others, and sending needs a role that may write to the stream. Every
decision goes to a manifest under `.claude/ingest-replays/`. When to run it and how to read the result
is in `docs/runbooks/ingest-forwarding-failures.md`.

## Reading the whole bill

```bash
pnpm cost:read --warehouse <warehouse id>                  # the month before this one
pnpm cost:read --warehouse <warehouse id> --month 2026-12  # a named month, up to yesterday if it is this one
```

Prints one month per AWS account and per Databricks workspace, and writes the same figures to
`.claude/cost/<month>.json`. No account's own view adds up to what is paid: each account's Cost
Explorer shows that account alone, and Databricks is bought through AWS Marketplace on the
management account.

AWS comes from Cost Explorer on the management account, which pays for every account: usage, tax
and everything else per linked account. It needs a profile on that account whose role may call
`ce:GetCostAndUsage`, which `ReadOnlyAccess` includes. The command uses `openjii-mgmt` unless
`--aws-profile` names another, so add it once beside the profiles above, in `~/.aws/config`:

```ini
[profile openjii-mgmt]
sso_session = openjii
sso_account_id = <the management account id>
sso_role_name = <your role>
region = eu-central-1
```

A member account's profile answers for that account alone, so check the number of accounts the
command says AWS answered for, under the AWS total. A request costs a cent.

Databricks comes from `system.billing.usage` at list price, per workspace and per pipeline,
warehouse and job. The billing tables cover the whole Databricks account, so any workspace's SQL
warehouse will do: it uses the profile named `dev` unless `--databricks-profile` names another, and
the warehouse you pass. The environment's Investigations warehouse is the one to pass, and
`databricks warehouses list -p <profile>` gives its id. Your user needs `USE CATALOG` on `system`,
`USE SCHEMA` on `system.billing`, `system.access` and `system.compute`, `SELECT` on
`system.billing.usage`, `system.billing.list_prices`, `system.access.workspaces_latest` and
`system.compute.warehouses`, and `CAN USE` on the warehouse. The billing tables hold only a
pipeline's id and a workspace lists only its own pipelines, so `--pipeline-profiles dev,prod` names
the pipelines of each workspace listed and the others keep their id. A warehouse or job with no
name is shown by its id.

Usage with no list price is in no figure, and the command says how many such records there were. A
free allowance such as `GENIE_FREE_USAGE` shows up there every month; a new product that does is
worth a look at the invoice.

The management account's AWS figures already hold Databricks' charge, and AWS marks a period whose figures can still
change as estimated, which the command repeats. A bill that cannot be read is named with its error
and the sign-in to try, the other one is still read, and the command exits 1. A workspace whose
pipelines cannot be listed keeps their ids, and the command exits 1 for that too.

## Setting a secret's value

```bash
pbpaste | pnpm secrets:set <dev|prod> <secret> --key <KEY>
```

OpenTofu creates these Secrets Manager secrets and Databricks secret scopes without a value, so the
value never reaches a plan or the state. The command reads it from stdin, so it stays off the
command line and out of shell history, merges it into the secret's JSON under the key, and prints
only which keys are still unset. It uses your `openjii-<env>` AWS profile; `--aws-profile` picks
another. A misspelt key is refused, since the service reading it would otherwise fail at its next
start.

| Secret                 | Name in Secrets Manager              | Keys                                                                                                                                                      |
| ---------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `auth`                 | `openjii-auth-secrets-<env>`         | `AUTH_SECRET`, `NOTIFICATION_UNSUBSCRIBE_SECRET`, `AUTH_GITHUB_ID`, `AUTH_GITHUB_SECRET`, `AUTH_ORCID_ID`, `AUTH_ORCID_SECRET`                            |
| `contentful`           | `openjii-contentful-secrets-<env>`   | `CONTENTFUL_SPACE_ID`, `CONTENTFUL_ACCESS_TOKEN`, `CONTENTFUL_PREVIEW_ACCESS_TOKEN`, `CONTENTFUL_PREVIEW_SECRET`                                          |
| `mailchimp`            | `openjii-mailchimp-secrets-<env>`    | `MAILCHIMP_API_KEY`, `MAILCHIMP_SERVER_PREFIX`, `MAILCHIMP_AUDIENCE_ID`, `MAILCHIMP_COMMUNITY_KIND`, `MAILCHIMP_COMMUNITY_ID`, `MAILCHIMP_COMMUNITY_NAME` |
| `status-contentful`    | `openjii-status-contentful-<env>`    | `CONTENTFUL_SPACE_ID`, `CONTENTFUL_ACCESS_TOKEN`                                                                                                          |
| `status-slack`         | `openjii-status-slack-<env>`         | none: the value is the webhook address, so leave out `--key`                                                                                              |
| `databricks`           | `openjii-databricks-secrets-<env>`   | `DATABRICKS_CLIENT_SECRET`, `DATABRICKS_WEBHOOK_API_KEY_ID`, `DATABRICKS_WEBHOOK_API_KEY`, `DATABRICKS_WEBHOOK_SECRET`                                    |
| `ses`                  | `openjii-ses-secrets-<env>`          | `AUTH_EMAIL_SERVER`, `BACKEND_EMAIL_SERVER`: set both with `pnpm secrets:ses-smtp`, below                                                                 |
| `play-review`          | `openjii-play-review-sign-in-<env>`  | `AUTH_PLAY_REVIEW_EMAIL`, `AUTH_PLAY_REVIEW_OTP`                                                                                                          |
| `serving-store-<role>` | `openjii-serving-store-<env>-<role>` | `username`, `password`, for each of `admin`, `writer`, `reloader` and `reader`                                                                            |

A serving store `password` goes further than the secret. For `writer` and `reloader` the command
also writes it to the pipelines' `serving-store-<env>` scope, then it runs the store's passwords
script on the instance through SSM Run Command, which waits until ClickHouse accepts every user's
password, so the store has taken the new one before the command returns. The command prints the SSM
command id first, and names it again if it stops waiting after two minutes. It then names the consumer to restart, if any. If a step
fails, it names what already holds the new password; run it again with the same value, not a new
one. A `username` must be the role's ClickHouse user, `openjii_<role>`, which OpenTofu names. This
needs `ssm:SendCommand`, `ssm:ListCommands` and `ssm:ListCommandInvocations` in the account, besides
the Databricks CLI login.

Two more targets are Databricks secret scopes, which the pipelines read. Each key is its own secret
there, so nothing is merged. The command writes them through the Databricks CLI, which holds your
credentials, with the profile named after the environment; `--databricks-profile` picks another.

| Secret                | Databricks scope                  | Keys                                   |
| --------------------- | --------------------------------- | -------------------------------------- |
| `webhook-scope`       | `node-webhook-secret-scope-<env>` | `webhook_api_key_id`, `webhook_secret` |
| `serving-store-scope` | `serving-store-<env>`             | `writer-password`, `reloader-password` |

SES signs SMTP in with a password derived from an IAM access key, so its value is made, not pasted:

```bash
aws iam create-access-key --user-name <env>-ses-smtp-user --profile openjii-<env> | pnpm secrets:ses-smtp <env>
```

It derives the SMTP password, stores the full address as both `AUTH_EMAIL_SERVER` and
`BACKEND_EMAIL_SERVER`, and prints the new key's id, never the password.

`dr` writes DR's secret in eu-west-1 and signs for SES there, with the `openjii-prod` profile, since
DR runs in the account it stands in for. Before a failover, `pnpm secrets:ses-smtp dr --copy-from
prod` copies prod's address into it instead, so DR's backend sends through prod's SES; a drill in
dev's account uses `--copy-from dev` and the `openjii-dev` profile. The order of a failover is in
[`docs/runbooks/procedures/dr-failover-email.md`](../../docs/runbooks/procedures/dr-failover-email.md).

A service reads its secrets when it starts, so a new value needs a restart. Rotating one, and what
to restart for each secret, is in
[`docs/runbooks/procedures/rotate-a-secret.md`](../../docs/runbooks/procedures/rotate-a-secret.md).

## Status page incidents

`pnpm status:incident` writes incidents for the public status page into Contentful, and holds back
what the status publisher would silently drop. It reads `CONTENTFUL_SPACE_ID`,
`CONTENTFUL_SPACE_ENVIRONMENT` and `CONTENTFUL_MANAGEMENT_TOKEN` (or `CMA`) from the shell or from
`tooling/devkit/.env`, and the environment has no default. It shares its Contentful client with
`pnpm cms:models`, which redacts the token from any error text. The publisher reads `master` only, so
`preflight` and `inspect` warn about any other environment. `docs/runbooks/support/status-page-incidents.md`
is the writing guide for the text.

```bash
pnpm status:incident preflight                                   # which settings are present, as booleans
pnpm status:incident inspect                                     # open and last 90 days, with what the publisher drops
pnpm status:incident draft --file /abs/new.json --dry-run        # validate and preview, no request
pnpm status:incident draft --file /abs/new.json                  # create the update and incident drafts
pnpm status:incident update --entry-id <id> --file /abs/update.json [--dry-run]
pnpm status:incident resolve --entry-id <id> --file /abs/resolve.json [--dry-run]
pnpm status:incident publish --entry-id <id> --dry-run           # reads Contentful, prints the preview and token
pnpm status:incident publish --entry-id <id> --review <token> --environment <name>
```

`draft`, `update`, `resolve` and `publish --dry-run` take `--target dev|prod` (default `prod`),
which says whose publisher will read the space. It sets the page link and the environment line in
the Slack footer exactly as the publisher does: `prod` links to https://status.openjii.org and
prints no environment line, `dev` links to https://status.dev.openjii.org and prints
`Environment: dev`.

A draft file holds the incident and its first update. `postedAt` defaults to now and the locale is
`en-US`:

```json
{
  "incident": {
    "title": "Uploads from the field app are delayed",
    "kind": "incident",
    "impact": "degraded",
    "components": ["data-intake"],
    "startsAt": "2026-11-04T08:30:00Z"
  },
  "update": {
    "stage": "investigating",
    "text": "We are looking into a problem with uploads from the field app.",
    "nextUpdateBy": "2026-11-04T12:00:00Z"
  }
}
```

An `update` file is `{ "update": { ... } }` and a `resolve` file is `{ "resolvedAt": "...", "update": { ... } }`
with the final stage `resolved` or `completed`. A dry run cannot read the incident from Contentful,
so it needs an `incident` block in the file, copied from `inspect`, to preview offline. A real run
ignores that block and reads the live entry.

A real `update` or `resolve`, and `publish` with or without `--dry-run`, also read the target
publisher's `status-feed.json` from `open-jii-status-state-<target>` with the AWS profile
`openjii-<target>`, so the preview starts from what Slack was actually told rather than from what
Contentful has published. Sign in with `aws sso login --sso-session openjii` first. The preview notes
when the publisher has not read everything published for the incident yet, or still owes Slack
earlier messages about it.

Every action validates first, by parsing the incident with the contract the publisher uses and by the
guide's rules: an incident never starts in the future, maintenance needs a planned end, the stage fits
the kind, and an update has text. A title and text are not blank and the title fits Contentful's
256 characters, no component repeats, an incident that began and ended over 90 days ago is refused
because the publisher reads only the last 90 days, a new update's next update time is still ahead
and its post time is not before the start. An update dated before the newest existing one only
warns, since it will not show as the newest. A failure lists every problem and sends nothing. Then it prints a
plain-text approximation of the page's incident card and the exact Slack message or messages the
publisher will send. Slack posts are final: a message is never edited or deleted, and editing an
update later does not post it again.

`draft`, `update` and `resolve` only ever write drafts, the update first and then the incident.
Each ends with a review token, a short hash of the incident's saved version and the id and saved
version of every update it links, printed beside the readable list it covers. After a successful
`draft`, the output also says that running it again creates a second incident and that `inspect`
shows what exists.

`publish` needs `--review <token>` and `--environment <name>`, which must equal the configured
`CONTENTFUL_SPACE_ENVIRONMENT`. It recomputes the token from live state and refuses when it
differs, for example after a text edit in Contentful. The refusal lists the live state, prints the
text as it now stands and the new token. When the token matches it validates the whole incident
again, checks the number of linked updates before it writes anything, publishes every update that
is a draft or has changes, and publishes the incident last. A token stays valid after a publish
that stopped half way, so a failure that lists the updates already published can be answered by
running the same command again.

`--dry-run` makes no request on `draft`, `update` and `resolve`. `publish --dry-run` is the
exception: it reads Contentful, so it needs credentials, and it prints the same preview and the
token and writes nothing.

An incident links 20 updates at most. `update` refuses when 19 are linked, which keeps the last
place for the update that resolves it, and `resolve` refuses at 20. When writing the incident fails
or times out after the update draft was created, the command reads the incident back before it
advises anything, and never advises deleting an update the incident links.

## Label taxonomy, for maintainers

`pnpm linear:taxonomy` prints the difference between the live `OJD` labels and the spec in
`src/linear/taxonomy.ts`, which mirrors `docs/agents/linear-taxonomy.md`. It writes nothing until
you name a phase:

```bash
pnpm linear:taxonomy                                  # dry run
pnpm linear:taxonomy --apply --step groups,creates    # additive, breaks nothing
```

Phases run in the order `groups`, `creates`, `renames`, `merges`, `retires`, cheapest and most
reversible first. Retiring a label hides it while leaving it on the issues that carry it, and can
be undone; nothing here deletes a label. The compliance series and the `wayfinder:` labels are
refused outright.

For per-ticket work, put the judgement in a change file and let `pnpm linear:apply <file>` do the
writing. It groups identical updates, batches them, and prints what it would do until you pass
`--apply`.

A row names its ticket by `issueId` or by `identifier`, and its state by `stateId` or by `state`,
the name as the board shows it. A row can also carry a `comment`, such as the evidence for a move,
and may carry nothing else. Comments are posted before any update, so a ticket never moves without
the evidence its row carries:

```json
[
  {
    "identifier": "OJD-2145",
    "state": "Ready For Prod",
    "comment": "Verified on dev on 9 October."
  }
]
```

This touches a workspace nine people share and Linear has no undo for a bulk change. Dry run,
show someone the counts, then apply one phase at a time.

## Why a command may refuse you

Repo-wide rules in `.claude/` keep secrets out of an agent's context and releases in human hands, so
an agent can be refused where you would not be. The refusal says what to do instead, and the answer
is usually that the tool needing the secret should read it itself.

Those rules cannot be relaxed in your own settings, so a refusal that blocks something legitimate is
worth reporting rather than working around. Run the command in your own terminal meanwhile.

## Working on the devkit

Commands live in `src/commands/`, shared pieces in `src/lib/`. Each command exports its logic as
pure functions taking their dependencies as arguments, with a thin `run(args)` at the bottom behind
an `import.meta.url` guard, so the tests never spawn a process or reach the network.

```bash
pnpm --filter @repo/devkit test
pnpm --filter @repo/devkit check-types
```

`src/hooks.test.ts` is the exception: it runs the docs-reminder hook from `.claude/hooks` against
scratch Git repositories with real session payloads, and skips itself where `jq` is not installed.
The hook sits outside this package, so CI may not run the test for a change to the hook alone; run
`pnpm --filter @repo/devkit test` after changing it.
