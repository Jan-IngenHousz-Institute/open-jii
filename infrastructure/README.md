# openJII infrastructure

OpenJII's cloud resources are declared with OpenTofu. Environment compositions live under `infrastructure/env/`, CI's own access lives under `infrastructure/foundation/`, and reusable modules live under `infrastructure/modules/`.

| Composition       | Region in `variables.tf` | Purpose                                                                                                                                                                                                                                        |
| ----------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env/dev`         | `eu-central-1`           | Development services and data paths.                                                                                                                                                                                                           |
| `env/prod`        | `eu-central-1`           | Production services and data paths, including cross-region backup configuration.                                                                                                                                                               |
| `env/dr`          | `eu-west-1`              | Disaster recovery configuration. It references some production resources and creates traffic-switching DNS records only when its cutover input is enabled. This directory establishes configuration, not evidence that a DR stack is deployed. |
| `foundation/dev`  | `eu-central-1`           | Dev's CI roles, GitHub trust, state bucket and lock table.                                                                                                                                                                                     |
| `foundation/prod` | `eu-central-1`           | The same for prod.                                                                                                                                                                                                                             |

Each composition has its own `main.tf`, variables and S3 state backend. There is no `env/staging` directory. Read the target environment's files before changing a module or interpreting a plan.

## Repository map

```text
infrastructure/
├── env/
│   ├── dev/
│   ├── prod/
│   └── dr/
├── foundation/
│   ├── dev/
│   └── prod/
├── modules/
│   ├── iot-core/
│   ├── kinesis/
│   ├── databricks/
│   ├── grafana/
│   ├── opennext/
│   └── ...
└── README.md
```

The environment compositions select the modules they need. The DR composition does not provision a Databricks workspace or Grafana, but it stores connection details for the existing production Databricks workspace in a Secrets Manager module. Dev and prod provision their own Databricks and Grafana resources. Follow the source references in each environment's `main.tf` for the exact current set.

## Foundation

`foundation/` holds what lets CI reach AWS: the GitHub OIDC trust, the deploy role, each environment's read-only plan role, the state bucket and the lock table. The environment roots only read these, so a change to CI's access goes through its own workflow.

A release runs the Foundation workflow before the infrastructure deploy whenever `foundation/` or the `iam-oidc`, `s3` or `dynamodb` modules change, and on every dispatched run with `deploy_infrastructure` on, which includes a prod release that deploys infrastructure. It plans with the environment's deploy role and applies with `GithubActionsFoundationAccess`, which only the `foundation-dev` or `foundation-prod` GitHub environment can assume, and only from `main` (or a `release/*` branch in prod). In prod the apply waits for the reviewers of `foundation-prod`; in dev it applies after the merge without approval, because the change was already reviewed in its pull request. A plan with no changes applies nothing.

`GithubActionsFoundationAccess` can change only the roles and policies named `GithubActions*`, the OIDC trust and the state backend. It may edit its own policy, so the permissions boundary `CiFoundationBoundary` caps what that policy can grant. A `GithubActions*` role it creates can still carry any policy, so the foundation role is admin by delegation, and the real gate is who may run its apply: the reviewers of `foundation-prod`, and a merge to `main` in dev. An admin created the role and the boundary by hand once in each account; the root then imported the role, and no root CI applies manages the boundary.

The deploy role keeps its broad IAM, S3 and DynamoDB rights for the environment roots, so the foundation root gives it an explicit deny on the CI access that exists today: the existing `GithubActions*` roles and policies, the boundary, the OIDC trust, the state bucket's and lock table's settings, and the foundation root's own state and its digest in the lock table. An environment root cannot change those. It can still create new IAM users and roles; limiting that is OJD-2011's work.

## Review a change

Use OpenTofu to format and validate the configuration in the target environment, then review its plan with the owners of that environment. The repository's [release workflows](../apps/docs/content/developers/contributing/release-workflows.mdx) describe approval and deployment order for dev and prod. The [Centrum status-view cutover runbook](../docs/runbooks/releases/centrum-status-cutover.md) covers its separate release sequence. `pnpm tf` runs `tf:dev`, which initialises and plans dev and never applies. Changes reach AWS only through the release workflows, which apply the plan the approver saw, with the OpenTofu version in `.opentofu-version`. To bump a provider, run `tofu init -upgrade` in each root, then `tofu providers lock -platform=linux_amd64 -platform=darwin_arm64`, and commit the lock files. Those runs sign in to Databricks with GitHub OIDC, through a federation policy on the service principal for each GitHub environment, so the providers' own Databricks credential reaches no saved plan. Plans still carry the backend's Databricks secrets until OJD-2122's second part moves them out. A local plan signs in as you instead: run `databricks auth login --host <workspace URL>` and `databricks auth login --host https://accounts.cloud.databricks.com --account-id <account id>` once, then set `databricks_auth_type = "databricks-cli"` in your local `terraform.tfvars`; `databricks_client_id` is then unused and can be left out. Planning every resource needs workspace and account admin rights; `oauth-m2m` with a service principal's client secret still works but keeps a long-lived secret on your machine.

## Plan environments

A pull request plans each environment in its own GitHub environment, `dev-plan` or `prod-plan`, never in `dev` or `prod`, which hold the deploy identities. A plan environment has no protection rules, because every branch's pull request uses it, so nothing it holds can change a resource. The Slack webhooks are the one exception that can write anything: each can post to its channel, a risk [`rotate-a-secret`](../docs/runbooks/procedures/rotate-a-secret.md) accepts. No other credential that writes belongs in a plan environment.

- **AWS:** `GithubActionsPlanAccess`, which the foundation's `iam-oidc` module creates. It trusts only `repo:Jan-IngenHousz-Institute/open-jii:environment:<env>-plan` and carries `ReadOnlyAccess` minus the data it would read: of the state bucket only the two roots' current state and no older versions, no DynamoDB items outside the lock table, no Kinesis records or SQS messages, no log events or Logs Insights results, and no RDS log files.
- **Databricks:** the account service principal `tofu-plan-<env>`, with USER access to the environment's workspace and a federation policy for the same subject, so it has no client secret. A plan without a refresh still reads the Databricks data sources, which is what the access is for. Every principal belongs to `account users`, so that group must hold no grant on our catalogs, schemas, tables or volumes; the check is below.
- **Secrets**, the same names in both: `AWS_REGION`, `AWS_ROLE_ARN`, `DATABRICKS_HOST`, `DATABRICKS_ACCOUNT_ID`, `DATABRICKS_CLIENT_ID`, `BACKEND_DATABRICKS_WAREHOUSE_ID`, `KINESIS_CREDENTIAL_ID`, `SLACK_WEBHOOK_URL` and `POSTHOG_GRAFANA_API_KEY`. The last two must equal the environment's own, or every plan shows the resources that hold them as changed. The plans also read `SLACK_WEBHOOK_URL_DATABRICKS`, `SLACK_WEBHOOK_URL_GRAFANA` and `SLACK_WEBHOOK_URL_POSTHOG`, and an empty one falls back to `SLACK_WEBHOOK_URL`, so copy any of them the deploy environment sets, with the same value. Neither sets one today.

To set one up after the foundation has created the role, first check, as a metastore admin on a SQL warehouse, that `account users` holds no grant at any level. The metastore's owner is the account group `admins (bog)`. Anyone else sees only the grants on objects they own or manage, so an empty result proves nothing for them, a workspace admin included. Without a metastore admin, the fallback is `SHOW GRANTS ON <object>`, run by the owner of each catalog, schema, table and volume. A grant on a catalog does not show a grant on a schema or table under it, so the query reads every level. It leaves out what Databricks grants the group in every workspace: the `samples` catalog of demo datasets, `USE CATALOG` on `system`, `system.ai` and its internal schema, and each catalog's `information_schema`, whose views show a reader only the objects it already has a grant on:

```sql
SELECT 'catalog' AS level, catalog_name AS object, privilege_type FROM system.information_schema.catalog_privileges WHERE grantee = 'account users' AND catalog_name <> 'samples' AND NOT (catalog_name = 'system' AND privilege_type = 'USE_CATALOG')
UNION ALL SELECT 'schema', catalog_name || '.' || schema_name, privilege_type FROM system.information_schema.schema_privileges WHERE grantee = 'account users' AND catalog_name <> 'samples' AND schema_name <> 'information_schema' AND NOT (catalog_name = 'system' AND schema_name IN ('ai', '__internal_ai'))
UNION ALL SELECT 'table', table_catalog || '.' || table_schema || '.' || table_name, privilege_type FROM system.information_schema.table_privileges WHERE grantee = 'account users' AND table_catalog <> 'samples' AND table_schema <> 'information_schema' AND NOT (table_catalog = 'system' AND table_schema IN ('ai', '__internal_ai'))
UNION ALL SELECT 'volume', volume_catalog || '.' || volume_schema || '.' || volume_name, privilege_type FROM system.information_schema.volume_privileges WHERE grantee = 'account users' AND volume_catalog <> 'samples' AND NOT (volume_catalog = 'system' AND volume_schema IN ('ai', '__internal_ai'))
```

It must return no rows. Then create the service principal with `databricks account service-principals create`, give it USER with `databricks account workspace-assignment update`, add the policy with `databricks account service-principal-federation-policy create`, and create the GitHub environment and set its secrets with `gh secret set --env <env>-plan`.

The plans skip the refresh, because the read-only identities cannot read every resource, and pass placeholders for the Grafana token and the PostHog key, whose providers then call nothing. Data sources are still read, so a new or changed data source shows its problems in the pull request plan, but only when OpenTofu can resolve it during the plan. One whose arguments depend on a value known only after the apply, such as `databricks_aws_unity_catalog_assume_role_policy` in `modules/databricks/workspace-storage-credential`, which reads the external id of the credential it creates, is read during the apply, so its first error comes in the deploy. What first fails after the merge, in the dev deploy or the nightly drift check, is a change that depends on live state: a provider upgrade that reads resources differently, or a change that relies on attributes someone changed outside OpenTofu. Plan such a change locally with a refresh before merging. A Grafana or PostHog data source read during the plan would fail in the pull request plan on its placeholder, so adding one also needs a real credential in the plan environments.

## Drift

Pull request plans skip the refresh, so a change made outside OpenTofu, in a console or by a script, would otherwise show up only in a release's plan. The Infrastructure Drift workflow (`.github/workflows/drift.yml`) plans the environment root and the foundation of dev and prod against the live resources every night at 04:00 UTC, without a lock and without applying.

Dev is compared with `main`. Prod is compared, root by root, with the newest PROD Release run, from a `release/<date>` branch or `main`, whose apply of that root succeeded, so merged but unreleased changes, dry runs and app-only releases are not mistaken for drift. The workflow, its actions and the OpenTofu version always come from `main`; prod's release is checked out whole under `deployed/`, only as data for OpenTofu to read, because its configuration also reads files outside `infrastructure/`, such as the SQL views and the metrics catalog. Dev's deploy applies OpenTofu only when `infrastructure/`, the SQL views or `.opentofu-version` change, so a merge that changes only another file OpenTofu reads, such as `docs/monitoring/metrics-catalog.yaml`, `apps/docs/redirects.json` or `asyncapi.yaml`, is reported on dev until the next infrastructure deploy applies it.

A root that differs posts its resource addresses, never values, to the environment's `SLACK_WEBHOOK_URL`, at most 40 lines, with the whole list in the run's summary. The plan's own output stays off the public log. A check that fails posts that it failed, and a night without drift posts nothing. Each check uses the environment's deploy identity, because a refresh needs to read every resource, and records no deployment on the environment. A prod release older than a change to the inputs `tofu.yml` passes can need one the check no longer passes; its check then fails and says so until the next release. Run it by hand from `main` in the Actions tab, for one environment or both.

## Secrets

OpenTofu creates the Secrets Manager secrets for authentication, Contentful, Mailchimp, Databricks, SES, Play review sign-in, the serving store's users and the status channel's webhook ([`modules/secrets-manager/container`](modules/secrets-manager/container/main.tf)), and the Databricks secret scopes the pipelines read, but never a credential in them, so no plan or state holds one. A value is set with `pnpm secrets:set <env> <secret> --key <KEY>`, or `pnpm secrets:set <env> status-slack` for the status channel's webhook, which is a single value; both read it from stdin, and [`tooling/devkit/README.md`](../tooling/devkit/README.md#setting-a-secrets-value) lists the secrets and keys. Rotating one is in [`rotate-a-secret`](../docs/runbooks/procedures/rotate-a-secret.md). OpenTofu used to hold these values, so the state bucket's earlier versions and the plan saved for the first apply after the change still contain them. Those copies stay sensitive until each value is rotated and the old one revoked at its source, after OJD-2122; for the Contentful key that waits until no supported mobile release carries it. Identifiers such as the Databricks host, account, client and warehouse ids are not credentials, but this repository and its Actions logs are public, so they stay GitHub secrets, which the logs mask. The PostHog project key and the dev nameservers are public anyway and are committed as defaults. Only the Slack webhooks, the PostHog key Grafana reads with and OpenTofu's own sign-in credentials still pass through it, because the resources that use them hold them; the rotation procedure's last section says how each is limited and rotated.

Production and DR changes need their own reviewed plan and release or recovery procedure. The presence of an `env/dr` directory alone does not establish a live failover target. Keep credentials and state out of Git; the `backend.tf` files name each environment's remote state bucket.
