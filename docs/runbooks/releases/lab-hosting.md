# Move Lab into the platform accounts

The owner approves each numbered gate below. The operator records the approver, time,
commit, expected changes, abort deadline and result privately. Keep account data,
auth callbacks, manifests, credentials and database exports out of GitHub. This is a
public repository, including its workflow logs and artifacts.

**The last simple rollback is before the first authoritative write in the new account.**
A real login, privacy action, notification or telemetry sync can cross that line.
Keep public traffic closed and workers paused until the owner accepts the copy.

**One owner step before the first Lab release.** After verifying the import on
`main`, the owner publishes the stable continuation tag `lab-v1.38.0` on the
commit that brought in the app, or the later verified source version in the
same format. Verify it is reachable from the release commit. Until then the
workflow skips Lab with a warning and semantic-release refuses a standalone
Lab release. Other applications can still release.

## Who checks each gate

The owner records every decision privately. A workflow check covers only the condition listed here.

| Gate                      | What the code checks                                                                                                  | What the owner checks                                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 1. Foundation             | Separate foundation plan and approval workflow.                                                                       | Policy scope, environment rules and human evidence writer.                                                              |
| 2. Dev preparation        | The stage defaults to off. A reviewed stage change enables resources.                                                 | Idle cost, plan contents and timing.                                                                                    |
| 3. Runner access          | The module limits the added read to the Lab owner secret.                                                             | Accept that grant on the existing role in each account. No separate automated approval.                                 |
| 4. Access and rehearsal   | Hosted settings and bootstrap credentials must validate.                                                              | Secret custody, membership, sign-in and rehearsal results.                                                              |
| 5. Platform access        | SQL checks the database and exact loss list. Production provisioning refuses public CONNECT.                          | Authorize the ACL change and test every platform client.                                                                |
| 6. Production capacity    | Both ceilings default to 1. No check orders the increase before preparation.                                          | Approve cost and confirm the increase before gate 7.                                                                    |
| 7. Production preparation | The workflow checks the stage order and presents the plan for review.                                                 | Certificates, delegation, runner access and a successful rehearsal.                                                     |
| 8. Freeze and transfer    | No automated freeze or approval. The offline verifier checks only the supplied inventory.                             | Stop writes, verify the recovery point, inventory, copy and deadline.                                                   |
| 9. Candidate              | Deployment checks the writer, version, expiry, SHA and digest. A successful rollout writes the receipt.               | Verify the actual data and approve the candidate.                                                                       |
| 10. Address and writes    | Forward DNS requires an unexpired matching import, candidate receipt, running revision and compatible parent records. | Check propagation and approve the first write. The workflow cannot keep users out.                                      |
| 11. Delivery and sync     | Both switches default off and require live production.                                                                | Approve each channel and check for duplicate deliveries.                                                                |
| 12. Dormancy              | No automated check.                                                                                                   | Confirm old compute is at zero and the old account stays frozen.                                                        |
| 13. Lab analytics         | Dev refuses activation. Production requires live hosting and the recording gate.                                      | Confirm the permissions, masking proof, approved notices, edge behaviour and project settings before releasing the key. |

## What merging does, before anyone enables anything

This inventory comes from source and mocked providers. There was no live plan or
state inspection. Compare it with the first real plan. **Stop the apply for any
unlisted resource, unexpected replacement or permission change.** Reconcile drift
with the owner before approving a new plan.

Both `infrastructure/env/<env>/lab.auto.tfvars.json` files set `lab_stage` to
`off` and `aurora_max_capacity` to 1. OpenTofu and the pinned release checkout
read the same file. Change it in a reviewed commit. Do not override the stage at
apply time. The release skips Lab builds and deployments even on `deploy_all` or an
explicit `lab` request while off. No Lab ECR lookup or push is needed.

| Root                                   | Expected change with committed defaults                                                                                                                                 |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `env/dev`                              | Zero Lab resources. The replication list and Aurora limits stay unchanged.                                                                                              |
| `env/prod`                             | Zero Lab resources. Move `module.lab_subdomain_delegation` to index `[0]` in state. Keep the four existing NS values and the 3,600 second TTL.                          |
| `foundation/dev` and `foundation/prod` | One new `lab-operations` inline policy per account on `GithubActionsDeployAccess`. No role replacement, trust change, loss of platform access or change to other roles. |
| DR                                     | The shared IAM module also changes here. Confirm ownership in the recovery plan.                                                                                        |

In dev, prod and DR, the web CloudFront module moves the existing PostHog
function and request policy under its `module.analytics_edge`. Expect state
moves only for those resources. The web distribution keeps the original
rewrite. Both analytics switches start off. The dev root also updates the
18 shared project insights to exclude Lab events. The deploy role gains the
four CloudFront actions listed under gate 13.

**Gate 1. Approve the foundation policy.** Merging can start the DEV Release Workflow
on main. The change to `modules/iam-oidc` selects the foundation job. The PROD
Release Workflow runs when dispatched from main or a reviewed release branch with
infrastructure enabled. After approval, `foundation-apply.yml` applies the saved
plan with the foundation identity. Merge alone does not grant access. Apply the
foundation changes in advance of enabling Lab, since the environment plan can run
before the foundation apply.

In `infrastructure/modules/iam-oidc/lab.tf`, substitute the target account ID,
its region and `dev` or `prod` for the three placeholders below.

| Actions added                                                                                                                                                               | Resource pattern                                                                        |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `cloudwatch:PutMetricAlarm`, `cloudwatch:DescribeAlarms`, `cloudwatch:DeleteAlarms`, `cloudwatch:ListTagsForResource`, `cloudwatch:TagResource`, `cloudwatch:UntagResource` | `arn:aws:cloudwatch:<region>:<account>:alarm:jii-instrument-tracking-<env>-*`           |
| `ecr:DescribeImageScanFindings`, `ecr:DescribeImages`                                                                                                                       | `arn:aws:ecr:<region>:<account>:repository/jii-instrument-tracking-<env>`               |
| `logs:GetLogEvents`                                                                                                                                                         | `arn:aws:logs:<region>:<account>:log-group:/ecs/lab-<env>:log-stream:privacy/privacy/*` |

An explicit Deny overrides the existing broad SSM grants for
`ssm:PutParameter`, `ssm:DeleteParameter` and `ssm:DeleteParameters` on
`arn:aws:ssm:<region>:<account>:parameter/lab/<env>/import` and the
`privacy/*` and `drill/*` subtrees under that same environment prefix.
It covers the private requests and the one-use claim, including bulk deletion.
Check the denial is in effect. It guards against mistakes.
Do not treat the denial or the writer check as an independent security boundary.

**Choose the human evidence writer at gate 1.** Record the ARN of an existing
owner-approved human SSO role in the target account in the private change
record. The repository does not name one. Stop if none is available. Have the
owner set the prod environment secret `LAB_IMPORT_WRITER_ROLE_ARN` to the
exact IAM role ARN, including its path. Keep the human role
separate from CI, task roles and the manifest uploader. Require permission to
read the relevant private receipts and create the approved parameters only.
Use that SSO session in the eu-central-1 Parameter Store console to create each
SecureString from reviewed JSON. Confirm account, role, name, encryption,
version 1 and audit event privately. Never overwrite or reuse a claim. A new
import at the fixed path needs fresh approval. The human writer updates
the existing parameter so its version increases. Never delete and recreate it. Keep parameter values out of commands, shell history and GitHub.
The deployment role still controls application releases and writes machine
receipts under `/lab/<env>/results/`. Treat those as reports to check against
private task and database evidence. They cannot authorize a change on their own.

Before enabling Lab operations, the owner confirms at gate 1 that both dev
and prod have deployment branch rules and that privacy execution and restore
require an independent reviewer. Keep dev limited to synthetic data.

Ship the dev web link and return allowlist with or before the first dev Lab release.
The dev link can lead to an unavailable host until then. Local returns remain on
`http://localhost:3100`. Prod still links and returns to `https://lab.openjii.org`.
Nothing redirects production to the candidate before cutover.

## First enabled dev plan

**Gate 2. Approve dev preparation and its cost.** Review gates 2 and 3 together
before approving the same plan. Change dev to `prepare`, keep
1 ACU and review the DEV infrastructure plan. A manual infrastructure-only run
uses `deploy_app=none` with `deploy_infrastructure` on. The dev infrastructure
apply waits for `approval-gate`.

**Preparation is one-way for protected resources.** Returning to `off` requests
destruction. The distribution, external secrets, WAF log group, manifest bucket
and key have `prevent_destroy`. Expect subsequent plans to stop. For a pause
keep the infrastructure and set service capacity to zero with workers stopped.
Returning to `off` requires a separate owner-approved retirement change that
accounts for each protected resource, preserves any required data and keys,
and explicitly transfers management or reviews protection and deletion changes.
The release deletion allowlist alone cannot override `prevent_destroy`.

The module mock counted 67 managed entries,
including three local random values. Each bare name below denotes one entry.

| Group                  | Expected managed entries in `module.lab[0]`                                                                                                                                                                       |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Certificates and DNS   | 2 `aws_acm_certificate`, 2 `aws_acm_certificate_validation`, 3 `aws_route53_record`                                                                                                                               |
| Edge                   | `aws_cloudfront_cache_policy`, `aws_cloudfront_distribution`, `aws_cloudfront_function`, `aws_cloudfront_vpc_origin`                                                                                              |
| Logs and firewall      | 2 `aws_cloudwatch_log_group`, `aws_cloudwatch_metric_alarm`, `aws_wafv2_web_acl`, `aws_wafv2_web_acl_logging_configuration`                                                                                       |
| Images                 | `aws_ecr_repository`, `aws_ecr_repository_policy`, `aws_ecr_lifecycle_policy`                                                                                                                                     |
| Compute                | `aws_ecs_cluster`, `aws_ecs_cluster_capacity_providers`, `aws_ecs_service`, 5 `aws_ecs_task_definition`                                                                                                           |
| Permissions            | 5 `aws_iam_role`, 7 `aws_iam_role_policy`, 2 `aws_iam_role_policy_attachment`                                                                                                                                     |
| Origin                 | `aws_lb`, `aws_lb_listener`, `aws_lb_target_group`                                                                                                                                                                |
| Manifest storage       | `aws_kms_key`, `aws_s3_bucket`, `aws_s3_bucket_ownership_controls`, `aws_s3_bucket_policy`, `aws_s3_bucket_public_access_block`, `aws_s3_bucket_server_side_encryption_configuration`, `aws_s3_bucket_versioning` |
| Credentials and config | 4 `aws_secretsmanager_secret`, 3 `aws_secretsmanager_secret_version`, 3 `random_password`, `aws_ssm_parameter`                                                                                                    |
| Network                | `aws_security_group`, `aws_security_group_rule`, 2 `aws_vpc_security_group_egress_rule`, `aws_vpc_security_group_ingress_rule`                                                                                    |

Outside that count the existing ECR replication configuration gains the Lab repository
filter. The service starts at desired count zero. Until migration succeeds and the
release starts a task, there is no healthy target or crash loop. The unhealthy-host
alarm treats missing data as non-breaching.

**Gate 3. Approve the change to the existing platform runner role in each account.**
One of the seven policies above, `lab-owner-injection`, appears on the migration
runner execution role at `prepare`. It adds only `secretsmanager:GetSecretValue`
on the exact ARN returned for `jii/instrument-tracking/<env>/owner`, including the
Secrets Manager suffix. No wildcard, runtime, signing or external secret is added.
The role already injects the platform master into platform migrations. The fixed
provisioning revision receives the master and Lab owner. Every Lab image runs
without the master.

### Idle cost and capacity

Keep a dedicated private load balancer in each environment. The platform load balancer
writes access logs and Lab's OAuth callback URLs carry codes and state, so sharing it
would put those in logs. Keep access and connection logs, CDN logs and request
sampling off. Check the 14-day WAF destination retains only COUNT and BLOCK with
query, Cookie, Authorization and Referer redacted.

These are budgeting estimates using assumed list rates, without a pricing API lookup.
For 730 hours, one 0.5 vCPU, 1 GiB task at $0.027/hour and the ALB at $0.027/hour
each cost about $20. Allow roughly $12 more for the WAF ACL and four rules, four
secrets, one KMS key and an alarm. Dev totals about $51/month running or $32/month
prepared. Both are zero for new Lab hosting while off. Exclude usage charges, logs,
shared capacity, storage and tax. Specifically, Container Insights charges
for cluster metrics, CloudWatch ingestion for application and WAF logs, NAT
data for image pulls, ECR replica storage in DR and WAF requests (assume
$0.60 per million) are outside this figure. Prod also has three external secrets beyond dev.
Use the platform cost report. There is no separate Lab budget.

Both clusters have a zero floor and 1,800 second pause timer. Lab closes idle
connections after 60 seconds. The first request after a pause can wait for the writer
to wake. Its connect timeout is 60 seconds. The ALB idle timeout and CloudFront
origin response timeout are both 90 seconds. Continuous probes use `/api/live`.
Use `/api/health` once per rollout for database and build identity. Scheduling it
would keep the writer awake.

Dev has `notification_delivery = "disabled"` and `telemetry_source = "disabled"`
in `env/dev/lab.tf`. No Databricks secret, read or grant exists for dev Lab.
The sync interval is zero. Never dispatch sync in dev. The disabled CLI exits 1.
For a controlled delivery test set `notification_delivery` to `"enabled"`, use only
synthetic destinations and revert it after the test. The SES adapter stays disabled.
The web process starts auth cleanup at boot and daily. It can briefly wake the
cluster. The rest of the platform can also prevent pausing.

## Provision and rehearse

**Gate 4. Approve access, secrets and the rehearsal.** Select an existing human
upload role in the destination account for `lab_privacy_uploader_arn`. Keep it
separate from the deploy role. Leave uploads closed until reviewed. Use synthetic
dev records only. Use the approved secret-entry procedure to populate the external
containers below, outside OpenTofu. Never reuse signing or database credentials.
The generated owner, runtime and signing material is sensitive in platform state.
Keep plan and state access restricted.

| Under `jii/instrument-tracking/<env>/` | Required contents                                                                                                                                                                                                                                              |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `access`                               | JSON keys `BOOTSTRAP_ADMIN_EMAILS`, `OPENJII_REQUIRED_ORG_ID` and `OPEN_ACCESS` as strings. Restrict the initial admin list. Confirm the preapproval rule separately. Use a fresh 32-byte hex `NOTIFICATIONS_ENCRYPTION_KEY` here only for dev delivery tests. |
| `github` in prod                       | `AUTH_GITHUB_CLIENT_ID`, `AUTH_GITHUB_CLIENT_SECRET`, `AUTH_GITHUB_ALLOWED_IDS`, `AUTH_GITHUB_BOOTSTRAP_ADMIN_IDS`. Verify the callback in the GitHub App. Preserve reviewed admission lists.                                                                  |
| `notification-encryption-key` in prod  | Transfer the existing 32-byte hex key privately so old encrypted destinations still decrypt. Prove a safe round trip before delivery.                                                                                                                          |
| `databricks` in prod                   | After approval, set `host` to `https://<workspace>.cloud.databricks.com`, `http_path` to `/sql/1.0/warehouses/<hex-id>`, plus `client_id` and `client_secret` for the reviewed read-only principal. No credential lookup while disabled.                       |

1. For dev, review gate 5 before creating the logins if possible. For prod,
   complete it before even applying `prepare`. Confirm ECR exists.
   Explicitly dispatch `deploy_app=lab` at `prepare`, with
   infrastructure off once applied. The job builds and scans the two images, pins
   digests and runs the platform provisioner, then the unchanged Lab migrations.
   It leaves the service stopped. Confirm the owner and runtime can log in separately.
2. The provisioner takes an advisory lock, checks ownership and rejects a foreign
   runtime role. The `instrument_tracking` login owns its database, has `CREATEROLE`
   and lacks `CREATEDB` and superuser. PostgreSQL 16 restricts its role administration.
   Migration 0000 installs trusted `btree_gist`. Migration 0006 creates
   `equipment_runtime`, grants DML and future-table defaults and restricts events
   to SELECT and INSERT. Public CONNECT and TEMP on Lab and CREATE on its public
   schema are revoked. Rerunning the provisioner preserves passwords.
   The owner has a 10-connection limit for one offline pool. When starting
   from zero, the job runs the same provisioner again after migration 0006
   creates the runtime role. The owner sets its limit to 30 before traffic.
   Each web task can use 10 pooled connections, one outbox client and one
   telemetry sync client. Two overlapping tasks can use 24 connections,
   leaving six spare under the runtime limit. Review these limits
   before scaling the service. They cap named logins, not all connections a
   role creator could open. A new role created by the owner would cause the
   next provisioning check to fail for unexpected membership.
3. Switch dev to `live` in a reviewed release. Confirm bootstrap runs before the
   service starts. Check sign-in, a printed synthetic seed label on the dev host
   when Seeds is approved, custody and history, privacy preview and rollback.
   The committed dev Seeds gate is closed. Keep real data and real channels out.
4. Check `LAB_ENVIRONMENT`, `BETTER_AUTH_URL`, `OPENJII_AUTH_URL`,
   `OPENJII_LOGIN_URL`, `OPENJII_SESSION_COOKIE` and `OPENJII_ADMIN_ORG_ID`
   against `infrastructure/modules/lab/main.tf`. A hosted URL requires the
   environment and the image's `NODE_ENV=production`. Never override it. The
   web service runs the notification worker and scheduler with its own tuple
   and providers. The image includes `scripts/notifications.mjs` for one-off
   use. No hosted job invokes it. At gate 11, enable the web worker only.
   Bootstrap shares the web providers. Verify the hosted settings
   before database work in bootstrap, privacy and notifications. Offline migration
   and privacy select `openjii` without GitHub secrets. The privacy task's
   injected secret list must be empty. It reads the Lab owner credential with
   its task role.
5. Require a live JII-testing membership for dev admin. A prod-only user must
   fail this check. Prod checks the production organization. Dev labels and login
   callbacks stay on `lab.dev.openjii.org`. Test that the edge drops production
   cookies on dev. Keep the retired `equipment.openjii.org` host out of the
   handoff. Each platform account uses its
   own `openjii-auth-secrets-<env>`
   container for `AUTH_SECRET`. Confirm independent generation by provenance
   without printing either value.

### Separate platform connection decision

**Gate 5. Obtain explicit owner approval per platform database.** This is
required before prod `prepare` and recommended in dev. Neither the infrastructure
apply nor the provisioner changes the platform ACL. The prod provisioner stops
before creating any Lab login if PUBLIC still has CONNECT. While it remains
open in dev, a Lab login or a new role the owner creates can use platform
connection slots and read catalog metadata. Review platform schema, table and
function grants as well. **The platform can reach Lab data** because its backend
still holds the cluster master. This remains true after changing CONNECT.

From an approved private SQL session as the platform database owner, run
`psql -X -f infrastructure/modules/lab/platform-access.sql` against the intended
platform database. The script lists every login, simulates revoking public CONNECT
in a transaction and rolls back. Check the database name, save the existing ACL
privately and reconcile service accounts, humans, rotation and monitoring.
`loses_connect` identifies logins that would need an explicit GRANT CONNECT to
retain access. It cannot flag a role that retains access through superuser or
`rds_superuser` membership. Review those separately.

Grant only reviewed platform logins, never the Lab owner or runtime. Repeat preview.
After the owner's explicit yes, pass `-v approved_database=openjii_dev_db` or
`-v approved_database=openjii_prod_db` to that same command. By default no login may lose
access. For intended losses only, also pass `-v 'accept_losses=["instrument_tracking"]'`
with the exact approved JSON array of names in preview order. A different database
or any difference in losses rolls back and exits nonzero. Check fresh sessions
for every required platform principal. After provisioning, confirm both Lab
logins are denied fresh platform sessions. Existing sessions can survive an ACL
change. Restore the recorded ACL if a required client fails and suspend prod
preparation until the owner approves a corrected grant list.

### Check the shared connection allowance

At a maximum of 1 ACU, the [Aurora PostgreSQL default connection limits](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/aurora-serverless-v2.setting-capacity.html)
are 189 on serverless platform versions 1 and 2, 193 on version 3 and
194 on version 4. Budget against **189** until the operator verifies the
writer. The Aurora module does not set `max_connections`.

Lab's two role limits total 40. The platform backend uses a shared pool of
one per task (`packages/database/src/postgres/database.ts` and
`apps/backend/src/common/database/database.module.ts`). Both environment
roots allow three backend tasks. At the ECS module's 200% deployment maximum,
allow six simultaneous backend pools. Those 46 connections leave **143**
of 189 before reserved slots, maintenance, migrations and other clients.
This is a budget, not a measurement of free slots or CPU headroom.

Before enabling Lab, have the database operator run `SHOW max_connections`
on the writer, check reserved slots and compare observed peak usage by
application and role with this budget. Stop if the remaining capacity cannot
cover the rollout. Recheck after scaling or a parameter change.

## Prepare production

**Gate 6. The owner approves prod ceiling 1 to 2 before `prepare`.** Make the
one-line change `"aurora_max_capacity": 2` in
`infrastructure/env/prod/lab.auto.tfvars.json`. Keep dev at 1. Review and apply
that change alone while Lab is off. Check writer health and capacity after the
apply. Check sizing against the source at freeze time. The target starts with
1 ACU for the entire platform. Schema creation and the import rehearsal already
compete for it. Even at 2 the applications can saturate the shared writer.

A higher ceiling allows more spend. At an assumed Frankfurt list rate of
$0.15 per ACU-hour, the extra unit costs $0.15 per hour actually used, up to
$109.50 per writer over 730 hours. Confirm that pricing assumption before approval.
With live notifications on, polling every 15 seconds keeps production awake,
even with zero visitors. At 0.5 ACU continuously that is 365 ACU-hours a month,
about $55 total minimum active compute at this rate. Only the difference from
platform usage is additional. Watch capacity, connections, latency and errors for
both apps. Stop the import for saturation or a platform regression.

**Gate 7. Approve prod preparation, the runner grant, secret custody and DNS
validation.** Require the completed gate 5 production CONNECT restriction.
Apply the same controls as gates 2 to 4 in the prod account. Confirm the approvals on the actual
GitHub environments before relying on them. A prod release needs `prod-approval`
before building and a further review of the infrastructure plan before apply.

1. Save the delegation and child zone records privately. Check TTLs, CAA, DNSSEC,
   unrelated records, existing printed links and the current CloudFront alias
   holder. Arrange access to both sides of the handoff and a maintenance window
   covering the longest cached answer. Stop if anything would be stranded.
2. Set `lab_stage` to `prepare`. Dispatch a prod infrastructure-only release.
   Keep the existing NS delegation. The parent validation CNAME cannot answer
   while the child is authoritative. Have its operator mirror the exact ACM
   validation CNAME into the child as soon as issued. Verify public resolution and
   certificate issuance in eu-central-1 and us-east-1. Retain the parent CNAME
   for renewal. No prod Lab A or AAAA alias should appear yet.
3. Populate the approved production secrets. Use `deploy_app=lab` with infrastructure
   off against the prepared commit to create the empty destination schema.
   Verify the service stays at zero. Rehearse the full copy and restore on
   disposable, private production-side targets. Use synthetic data until approved
   for protected copies. Measure the maintenance window and rollback deadline.
4. Before copying any real data, require an integrated build with the Lab release
   config, version matcher, infra tests and restore login fixture passing. Prove
   the privacy manifest version mapping described below with retention and replay.
   **Stop if the app still assumes source and destination object versions match.**

## Freeze and verify the copy

**Gate 8. Approve downtime, the data transfer and the recovery point.** Agree on
the point in time, operators, private transfer channel, expiry of temporary data
and the owner who can reopen writes. Block new traffic to the old service,
including login, and pause releases, privacy processing, scheduled sync,
notification delivery and all other writers. Drain tasks and transactions.
Keep the old database accessible only to the transfer operator. Record the last
committed events and queued deliveries. Verify no new writes, take a recovery
point and prove it is restorable before proceeding.

1. Work privately with TLS and encrypted temporary storage. Export only
   `instrument_tracking` using matching PostgreSQL tools. Compare schema and
   migration journal hashes against the destination. Stop on drift. Resolve it
   first on an isolated copy using reviewed migrations. Never copy cluster roles,
   ownership, ACLs, master material or platform tables.
2. Use a reviewed `pg_dump --format=custom --data-only --no-owner --no-acl`
   archive. Inspect the restore list. Exclude the Drizzle journal already applied
   at destination and any other prepopulated rows accounted for in rehearsal.
   Load into the prepared database as the Lab owner in the rehearsed dependency
   order with `pg_restore --exit-on-error --single-transaction --no-owner --no-acl`.
   Keep constraints and audit protections enabled. Stop for conflicts or trigger
   side effects. Preserve event history and the privacy ledger verbatim.
3. Compare row counts, ordered checksums by stable key, sequence positions,
   constraints, indexes, events, custody, pending notifications and privacy
   decisions. Verify runtime grants and rejected event updates. Check the last
   committed markers. Invalidate old sessions under the approved sign-in procedure
   and require fresh login. Keep workers disabled and record any intentional
   differences privately.
4. Inventory every referenced manifest by key, source version, schema, decision
   and digest. Use the approved human upload role for
   `jii-instrument-tracking-prod-privacy-manifests-<account>` under `manifests/`.
   Send the explicit SSE-KMS algorithm and destination key ARN. Preserve bytes.
   Use the restricted reader to verify each new version and digest. Keep bucket
   keys off and versioning on. No expiry rule applies.
5. Copying produces new version IDs. Preserve a restricted, reviewed binding
   from each original key, version and digest to its destination counterpart.
   Require a one-to-one match for every referenced version. Test the app's
   reconciliation and replay on an isolated copy. Never substitute the latest
   version or edit historical ledger rows. Unresolved versions block cutover.

### Reconcile the frozen manifest inventory

Work in a restricted directory outside the checkout. The owner compares the
number of distinct decision sets with a fresh count of
`privacy_owner.retention_sets` on the frozen source. Stop for any missing
set, including an unexpectedly empty export. Keep the following files together.

| Private file                        | Contents                                                                                                                                                                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `inventory.json`                    | An object with arrays `source` and `copies`. For each set, export `id`, `schemaVersion`, `objectVersion` and `manifestDigest` from the frozen ledger into `source`. Add `sha256` for the raw bytes read at that exact source version. Keep registration order. |
| Each entry in `copies`              | Record `key` as `manifests/<id>.json`, `sourceVersion` from the ledger, `destinationVersion` from the upload response and `sha256` of the copied bytes.                                                                                                        |
| `<id>.json` and `<id>.receipt.json` | Have the restricted reader download the explicit destination version. Save that response body and its separate JSON metadata including `VersionId`. Verify expected bucket owner, key and encryption before accepting either file.                             |
| `ledger.json`                       | Independently export the destination database's full set of rows as an array with `id`, `schemaVersion`, `objectVersion`, `manifestDigest` and `canonical`. Use the original stored version in this export.                                                    |

From `apps/lab`, run `node scripts/reconcile-manifests.ts "$PRIVATE_DIR" "$SOURCE_COUNT"`.
Set `SOURCE_COUNT` from the independent frozen database count. Missing, empty
or differently sized inventories fail. The restricted reader attests the
destination versions. The script checks receipts offline and does not query S3. Compare that count with
the source. It checks every key, both versions, byte hash, canonical digest,
identity and destination ledger row. A failed check blocks gate 9. Sign and
retain the inventory and receipts privately for recovery. On a subsequent
restore include sets registered after cutover, using their native version on
both sides. The live app reads existing snapshots by the original binding.
Never supply a copied version in place of an existing snapshot's version.

**Gate 9. Approve the verified import and candidate start.** Keep public access
closed. Freeze production releases from every other ref until main carries the
applied stage and import version. Reserve the next Parameter Store version
(1 on first creation) and commit it as `lab_import_version` alongside
`lab_stage="imported"`. Keep it pinned through both DNS steps. Dispatch
`deploy_app=lab` with infrastructure on. Wait for the scans. Before approving
the saved plan, have the gate 1 human SSO role write the following four fields
as JSON in SecureString `/lab/prod/import`.

| Field      | Value                                                                   |
| ---------- | ----------------------------------------------------------------------- |
| `verified` | Boolean true, only after the copy passes all checks.                    |
| `sha`      | Full release commit.                                                    |
| `image`    | Complete Lab ECR URI ending in `@sha256:<digest>`.                      |
| `expires`  | Agreed rollback deadline in RFC 3339 UTC with seconds and a trailing Z. |

Check the returned version against the commit. Attach the checksums, recovery
point and sign-off to the private change record. Stop on any discrepancy.

Every candidate deploy checks `LastModifiedUser` against the designated role
or its assumed-role session in the target account. It checks version and
modification time against the value it read, checks expiry and repeats the
binding check before rollout and before saving the receipt. Confirm the human
operator and independent approval in the private record. The release runs provisioning,
migration and bootstrap. It starts a private probe with the candidate image,
checks liveness, database health, version, revision and login, then updates the
service. Verify the running digest and `/lab/prod/released`. The old NS delegation
remains. Workers stay disabled. Bootstrap and routine auth cleanup may change
this candidate, which can still be discarded. Run the isolated drill below.
Recheck the transfer evidence and review every intervening commit before live.

The plan reads the marker into protected state. Forward handoff and initial
publication require an unexpired marker, an `imported` receipt with its version,
SHA and digest, and the matching task revision running at desired count.
The workflow rechecks the marker before the approved forward change. Allow time
for completion before expiry. No check interrupts a change already in flight.
A live receipt cannot authorize a fresh forward handoff.

Only a dedicated production release with `deploy_app=lab` or `none` can change
Lab infrastructure. Other plans hold Lab and its dependent replication
configuration unchanged once enabled or when the stage cannot be confirmed.
Automatic deployments require an aligned live stage and import version.
Failures in the automatic Lab build or rollout warn and leave the platform
release running. Check the receipt and rerun Lab separately.

## Transfer the address and reopen

**Gate 10. Approve the hostname transfer and the write boundary.** Confirm the
source is still frozen. Keep a tested maintenance control covering both origins
through DNS propagation. If there is no such control, treat the start of this
step as permission to accept writes and the end of simple rollback.

1. Before interrupting DNS, prepare two reviewed commits on separate
   `release/*` branches from the same verified candidate. The first sets
   `lab_stage` to `handoff` and the second sets it to `live`. Keep
   `lab_notifications` and `lab_telemetry` false in both. Record the SHAs,
   prepare the rollback refs, verify the existing running image and certificate,
   and have approvers and both DNS operators available. Start each PROD Release
   Workflow from the corresponding branch, leaving `ref` blank.
2. Agree on a stop time. Budget **10 to 30 minutes between applies** for
   planning, review, CloudFront deployment and DNS publication. This is a
   scheduling estimate, not a measured duration or a maximum. Replace it with
   rehearsal timings. The gap lasts from NS withdrawal until the new records
   are published. A resolver that caches a negative answer near the end can
   extend that gap by the lesser of the parent SOA record TTL and its MINIMUM
   field. Verify both on the authoritative parent before starting. With the
   Route 53 defaults, allow another 900 seconds, or roughly **10 to 45 minutes**
   of disruption. Slow approvals, retries and distribution propagation can
   extend it further. Schedule maintenance through cached referrals too.
3. Arrange the cross-account CloudFront alias release and ownership proof
   with the source operator. Verify the source can reclaim the name on
   rollback. Keep its distribution and zone available. Freeze other DNS
   changes. Have the first plan reviewed before releasing the old alias.
   Coordinate its release as close to the switch as possible. Stop if the
   new distribution cannot claim the name.
4. **First apply, withdraw delegation.** Run the `handoff` branch with
   `deploy_app=none` and infrastructure enabled. From `imported` the only
   DNS removal is the Lab parent NS set. The candidate stays running privately.
   Require the change to be in sync. Query every authoritative parent server
   directly for NS, A and AAAA at `lab.openjii.org` and confirm all three
   sets are absent. Record the time. Fresh clients can see a name resolution
   error. Cached referrals may reach the old zone for up to the 3,600 second
   delegation TTL. Some users may see maintenance or a failed connection.
5. **Second apply, publish addresses.** As soon as the gap is confirmed,
   run the prepared `live` branch with `deploy_app=none` and infrastructure
   enabled. Approve a fresh plan for the new CloudFront alias and parent A
   and AAAA records. The plan reads the parent and refuses publication while
   an NS set remains. It also refuses a direct return to `imported` while
   either address exists. Do not reuse a plan after an external DNS edit.
   On failure or expiry of the agreed window, inspect the actual record sets
   and distribution aliases and follow the recovery steps below.
6. Verify authoritative answers, multiple recursive resolvers, TLS, redirects,
   a printed `/l/` link and login rendering on the already running candidate.
   Now roll Lab from the reviewed `live` branch with `deploy_app=lab` and
   infrastructure disabled. Its build and scan take place after publication.
   Allow the rollout probe through maintenance. Verify the new version, SHA
   and database health. Wait out cached referrals. Keep main aligned with
   the approved stage before resuming routine releases.
7. Obtain the owner's explicit go-ahead for authoritative writes. Open only
   the new service. Verify both sign-in paths, admin boundaries, inventory,
   history and an approved audited write. Record the first write and monitor
   alarms, auth failures, target health and the platform alongside Lab.

Search indexing stays disabled. To allow it on live production only, review
`lab_allow_search_indexing=true` separately. Apply and roll the web service
so redirects, page metadata and robots.txt agree.

**Gate 11. Approve each outbound channel.** Confirm the original delivery queue
was drained or reconciled and the old workers remain stopped. Verify the
notification key and SES identity for `notifications@mail.openjii.org` with
a controlled recipient. Only now change `lab_notifications` to true in
`infrastructure/env/prod/lab.auto.tfvars.json` and roll out. Check for
duplicate deliveries and remember that polling prevents pausing.

For telemetry, require a separate read-only grant review in `open_jii_prod` for
the required `jii_data_platform.fleet` views. Verify the principal, warehouse
and allowed scope privately. Populate the prod secret before setting
`lab_telemetry` true. The release runs a 90-day sync followed by a two-day sync
before updating the service. Check coverage and freshness, then confirm the
180-minute interval. Disable the switch and roll back the worker configuration
on errors. Dev has no scheduled sync.

### Rollback and credential changes

- To resume a paused prod service at `live`, verify the service still names
  the web revision in `/lab/prod/released`. Dispatch `deploy_app=lab` with
  infrastructure disabled from the aligned live commit. A matching live
  receipt allows restart at one task. The first rollout after DNS publication
  still requires the approved import binding and deadline.
- Failed provisioning, migration or bootstrap stops before the service update.
  If service rollout or verification fails, the job attempts to restore the prior
  task revision and count. Verify both in ECS. Database changes, outbound effects,
  DNS, IAM and secret versions persist. Check schema compatibility before
  redeploying a previous app revision. Never use `off` to undo preparation.
- **Before the first authoritative write**, keep both sides closed. Record
  `lab_rollback=true` on each reverse step with the same import version.
  This suspends Lab operations and permits DNS recovery even after expiry.
  To advance again, return to `imported`, repeat the freeze and copy, clear
  the rollback flag and pin a higher import version at gate 9. In
  `imported`, verify the existing delegation and original distribution alias.
  From `handoff`, reclaim the original CloudFront alias and verify TLS and
  child-zone answers, then apply `imported` with infrastructure alone to
  restore the saved NS set. From `live` or a partial publication, first apply
  `handoff` with infrastructure alone to withdraw any addresses and release
  the target alias. Confirm the same empty parent state as in gate 10 before
  taking the `handoff` recovery path. Stop the candidate and verify public
  resolution, TLS and database consistency before reopening only the source.
- **After the first authoritative write**, freeze both sides, preserve both
  recovery points and reconcile changes, privacy operations and deliveries.
  The owner approves a single authoritative copy before traffic resumes.
  DNS alone cannot roll back data.
- For a prod sign-in incident, obtain approval to set `production.github_only`
  to true in `infrastructure/env/prod/lab.tf` and redeploy. Only the selected
  `AUTH_PROVIDERS` changes for web and bootstrap. Keep every `OPENJII_*` value,
  including the admin organization, and the hosted tuple. Verify a known GitHub
  admin before changing access. Revert after the openJII check passes.
- For an approved runtime password rotation, schedule a short maintenance window.
  Change only `lab_runtime_generation` to a fresh persistent value in the target
  stage file. Inspect the plan for the runtime password, secret version and
  consuming revision. Keep owner and signing credentials unchanged. Release Lab
  with infrastructure on. New connections may fail between secret promotion and
  `migrate.ts` setting the matching SCRAM verifier. Check fresh runtime login,
  new task generation and health. On interruption keep traffic closed and rerun
  the same release to complete the pair. Do not roll back one half alone.
  The platform master rotation and provisioner do not rotate this password.

## Operating the service

Use the approved workflow from `main`. Manual callers need repository workflow
dispatch access. Verify reviewers and branch restrictions against the environment
settings before enabling anything. Each job assumes the target account's
`GithubActionsDeployAccess` through OIDC using `AWS_ROLE_ARN`. The restrictions
below describe the workflows. Only security adds a read-only session policy.
The deployment and all three operations share one queue per environment.
`queue: max` keeps a new run from replacing the pending job. Check that the
preview is still within its 24-hour window when execution reaches the queue head.

| Workflow           | Who starts it and who approves                                                                                       | Boundary                                                                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `lab-privacy.yml`  | Operator, live only. The target check uses `dev` or `prod-approval`, then the job enters `dev` or `prod`.            | Cannot execute without the private request, matching preview and human claim. |
| `lab-restore.yml`  | Operator, imported or live. Same target check and environment as privacy.                                            | Cannot restore the platform cluster. It tests a prepared private copy.        |
| `lab-security.yml` | Operator in live dev or prod, or daily at 05:23 UTC in live prod. Target environment only, no extra `prod-approval`. | Cannot update workloads or read application secrets.                          |

The privacy workflow checks the human-written private request, a matching
preview less than 24 hours old and an operator claim tied to the exact run.
Restore needs the private drill request and matching tagged resources.

Security compares the running digest with the released image, checks the target
alarm and ECR findings and rescans the digest with Trivy. For drift or a scan
failure, hold releases and review the restricted evidence before remediation.
It never calls the database health endpoint.

### Privacy requests

1. Get approval for the specific operation and operator. Have the gate 1 human
   SSO role create the request. Use an opaque request
   UUID and a private SSM SecureString at `/lab/<env>/privacy/<uuid>/request`.
   Include only `operatorId`, `operation` and the required fields. Use `caseId`
   for `erase`, `decisionSetId` for `retention`, or `manifestId`, `schemaVersion`
   (integer 1), `objectVersion` and `manifestDigest` (64 lowercase hex characters)
   for `replay`. All target IDs are UUIDs.
2. Dispatch `preview` with environment and request UUID. Review
   `/lab/<env>/results/privacy/<uuid>/preview` against the private task result
   and ledger with the owner. Verify counts, binding and object version.
   Retention discovers the immutable manifest reference during preview.
   Never enter case details, operator ID or object metadata in run inputs.
3. After approval, the same actor dispatches `execute` in a new run within 24
   hours at the same workflow commit, request and released revision. A merge
   to main or a changed release requires a fresh UUID and preview. Verify the
   execution run ID, actor, first attempt and commit in GitHub.
4. When the job waits for the private claim, the gate 1 human SSO role has five
   minutes to create `/lab/<env>/privacy/<uuid>/claimed`. Use JSON with `run`
   set to the execution run ID as a string and `preview` set to the entire
   verified preview JSON object. The workflow compares the sealed copy with
   the receipt, rechecks request and deployment and refuses another run or
   rerun. No claim means no execution.
5. Inspect `/lab/<env>/results/privacy/<uuid>/execute` privately. If the
   claim exists without a receipt, check the task result and ledger. Reconcile
   any effects before seeking approval for a new request. Never retry blindly.

### Recover only Lab

Use the platform cluster recovery window, three days in dev and six in prod.
There is no Lab-specific 30-day window, locked copy or vault lock. Check the
earliest and latest restorable points before agreeing to a target. The owner
approves access, cost, recovery point and any later promotion separately.

1. An authorized platform database operator restores the shared cluster to a
   temporary encrypted private cluster at the agreed time. Keep that full copy
   inaccessible to Lab, CI and application traffic. Record elapsed time and
   the last consistent event. Export only `instrument_tracking` using the
   protected copy procedure above. Keep the platform on the original writer.
2. Load Lab into a separate private, encrypted Aurora PostgreSQL drill cluster
   in eu-central-1. Name both cluster and writer
   `jii-instrument-tracking-drill-<id>` where the ID is two groups of digits
   separated by a hyphen. Tag both `LabDrill=<id>`. Use a distinct database
   security group that allows only the drill task and approved restoration
   operator. Use fresh credentials throughout. Never forward a live secret.
3. Store the temporary Lab owner password as a plain string inside the tagged
   secret `jii/instrument-tracking/<env>/drill/<id>`. Create a temporary tagged
   execution role for image pull and injection of only this secret. Review
   permission to pass that exact role. Tag the task security group the same
   way. Check it has no ingress and allows egress only to the drill database
   and necessary HTTPS endpoints. Review these policies and routes manually.
   The script checks identifiers and tags, which cannot prove isolation.
4. Have the gate 1 human SSO role save `executionRole` (ARN) and
   `taskSecurityGroup` (ID), `accountId` (approved account as a string) and
   `databaseSecurityGroup` (the sole drill DB group ID) as JSON in SSM
   SecureString `/lab/<env>/drill/<id>/request`. Dispatch Lab restore with
   environment and ID. It needs a running released revision. During an outage
   with no such revision, keep the restored copy offline for a separately
   approved isolated acceptance using the last verified digest.
5. The task has no task role. It binds the test server to loopback but retains
   the hosted `BETTER_AUTH_URL`, full identity tuple and provider selection
   from the deployed web task. The image supplies `NODE_ENV=production`.
   Signing material and any GitHub login fixture are disposable. No live OAuth,
   delivery or telemetry credentials enter the drill. Verify login rendering,
   health, custody, history, constraints and the drill's audited write. The
   script records `/lab/<env>/results/drill/<id>/accepted` privately and
   deregisters the task revision. The owner checks that receipt against the
   drill evidence before accepting it.
6. Measure data loss and time to recovery. Before any real recovery, freeze Lab
   writes and use a clean copy without drill writes. Reconcile all later
   erasures, retention decisions and manifest versions in private isolation.
   The live privacy workflow targets the live service. Never point it at the
   drill. Verify replay, grants, checksums and runtime login before the owner
   approves replacing only Lab data. Preserve the current Lab recovery point
   for backout. After evidence review, clean up only the temporary recovery
   resources under the agreed retention policy.

### Rehearse Seeds and missing manifest snapshots

Use a private operator host with the reviewed checkout. Use the same drill ID,
request and isolated cluster as above. Name its sole database security group
`jii-instrument-tracking-drill-<id>-db`. On the cluster and this group require
`LabDrill=<id>`, `Project=open-jii` and `Purpose=lab-restore`. Allow the
operator to read the private request and `/lab/<env>/deployment` to check the
account, approved network and platform database group before connecting.
Set `RESTORE_DRILL_ENVIRONMENT` to `dev` or `prod`, then `RESTORE_DRILL_RUN`, `RESTORE_DRILL_CLUSTER` and
`RESTORE_DRILL_ACCOUNT_ID` from the owner's approved record independently
of the current AWS session. Set `DB_HOST` to the cluster endpoint, `DB_NAME`
and `DB_USER` to `instrument_tracking`, `DB_SSL=true` and `DB_TLS_CA_FILE`
to the trusted local bundle. Supply only the temporary `DB_PASSWORD`. Set
`SEEDS_PILOT` to `{"mode":"closed"}`, `SYNC_INTERVAL_MINUTES=0` and
`TELEMETRY_SOURCE`, `NOTIFICATIONS_DELIVERY` and `NOTIFICATIONS_EMAIL_ADAPTER`
to `disabled`. Remove alternate database settings and outbound credentials.

From `apps/lab`, run `node scripts/seeds-restore-rehearsal.ts`. It checks
caller, cluster and network metadata before migrating the isolated copy and
checking stock and privacy inventory. For a recovery point missing later
snapshots, set `RESTORE_OPERATOR_ID` to a current independent Lab administrator
and run `node scripts/reconcile-manifests.ts "$PRIVATE_DIR" "$SOURCE_COUNT" --recover-drill`
only with the owner's approval. This checks the same target and reconstructs
missing snapshots in one owner transaction. It refuses conflicting rows and
never executes an erasure. Export the resulting ledger and repeat the offline
check. Rehearse privacy previews and approved replay in isolation before
opening any restored copy. Do not copy drill events into the recovery target.

## Original hosting inventory

Counts cover the hosting branch before the app layers join it.

| Kind          | Added or changed                                                                                                                                                                              |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OpenTofu      | 12 new `.tf` files (two environment entries, seven Lab module files, one foundation policy, two test fixtures), five existing `.tf` files changed, two stage JSON files and two Seeds gates.  |
| Workflows     | Four new workflows (Lab deploy and the three operations above), nine existing workflows changed and two edited composite actions.                                                             |
| Python        | Six standard-library helpers and one test file under `.github/lab/`.                                                                                                                          |
| JavaScript    | A provisioning script, integration test, edge template and redirect tests in `infrastructure/modules/lab` and the candidate probe in `.github/lab`. The existing docs workflow guard changed. |
| Shell and SQL | Three Bash test runners, a Compose fixture and one platform access SQL script.                                                                                                                |
| Tests         | Four OpenTofu test files with six Lab module, one IAM and 18 root cases, a PostgreSQL 16 integration test, 22 Python cases, two edited auth test files and the extended release guard.        |

Of the previous Python deployment scripts, one survives
as adapted logic in `privacy_task.py`. Five new helpers share the runner's
standard Python and AWS CLI. Application code and its build remain Node and pnpm.

| Helper            | Reason for keeping this work together in Python                                                                                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `cutover.py`      | Checks stage direction and evidence with the same Parameter Store client before planning and after approval.                       |
| `runner.py`       | Parses CLI JSON and checks ECS task identity, exits and cancellation once for all four workflows, without exposing raw output.     |
| `deploy.py`       | Uses the same client across digest checks, sequential tasks and exception handling that restores the prior revision and count.     |
| `privacy_task.py` | Retains the old strict JSON parser, bounded counts and immutable decision binding in one tested implementation.                    |
| `restore.py`      | Cross-checks nested cluster, role, network and secret records before registration and guarantees a cleanup attempt.                |
| `security.py`     | Compares every running task digest with the same release record and checks alarm and scan responses without an app checkout build. |

The `deploy_workflow_guard` job in `.github/workflows/pr.yml` runs the docs guard,
22 redirect and cookie checks (`node --test infrastructure/modules/lab/tests/canonical.test.mjs`),
Ruff 0.17.6 lint and format checks and `python3 -B -m unittest discover -s .github/lab`.
The docs guard runs on every pull request. Hosting changes run the Lab,
IAM, analytics edge, OpenNext CloudFront, PostHog and root provider mocks,
the edge and dispatch contracts and two private
PostgreSQL 16 projects for provisioning and recovery contracts. The full Lab
application and browser suites run separately for application changes.
Local actionlint 1.7.12 reports `queue: max` in the four Lab workflows and
the three existing uses in `deploy.yml`, `dev-release.yml` and
`production-release.yml`. Filtering just that
diagnostic left all changed workflows clean. ShellCheck and Pyflakes were disabled
for that check.

For local review use the pinned OpenTofu version, backend-free initialization and
mock providers. From `infrastructure/modules`, run `tofu test` inside each of
`lab`, `iam-oidc`, `analytics-edge`, `opennext/opennext-cloudfront` and `posthog`.
From the repository root, run `node --test infrastructure/modules/analytics-edge/tests/viewer.test.mjs`,
`bash infrastructure/modules/posthog/tests/roots.sh` and `bash infrastructure/modules/lab/tests/roots.sh`.
No cloud credentials are needed. From the root with Node 26, Docker Compose,
OpenSSL, `pg_isready`, `psql` and Lab dependencies installed, run
`bash infrastructure/modules/lab/tests/provision.sh`. The test uses this checkout's `apps/lab`.
For a separate read-only checkout, set `LAB_SOURCE` to its absolute `apps/lab` path. Compose assigns a free
loopback port, printed on startup. The exit trap takes down only its
`labport-5-<pid>` project. It checks the unmodified migrations, trusted extension,
SCRAM login, role isolation, ACL preview and repeat provisioning.

Run `bash infrastructure/modules/lab/tests/liveness.sh <local-image-id>` with
`jq` and an already built Lab image. It checks the rendered ECS commands from
the module mocks and runs the exact IPv4 probe against that image without
network access. Startup auth cleanup cannot reach the test database in this
check. The probe must still succeed. Other platform services keep `localhost`.

## Leave the old account dormant

**Gate 12. The owner accepts the new service and freezes account `243111812735`
until a later review.** Confirm all reads, writes, privacy processing, DNS and
approved outbound work use the new account. Keep old releases, access, schedules,
workers and integrations frozen. Record the retained data, audit evidence,
recovery limits, access custodians and ongoing storage and fixed charges privately.

Set old services to zero desired tasks and verify no one-off work remains. Read
the source sizing at freeze time. Obtain explicit approval for
the old writer's zero floor and auto-pause after checking engine support. Stop
all connection sources and verify zero idle compute after the pause interval.
If it cannot pause, record the remaining cost and escalate before declaring
dormancy. Leave the account frozen at zero idle compute for the owner's review.

## Approve analytics separately

**Gate 13. The owner approves Lab analytics only after the masking check
passes and the deploy permission and recording gate are in place.** Record
the decision privately. Keeping Lab live without analytics is supported.

1. **Apply the permission first.** In an earlier release with both switches
   off, complete the dev and prod foundation changes. The pipeline uses
   `GithubActionsFoundationAccess` to grant `GithubActionsDeployAccess`
   `cloudfront:CreateResponseHeadersPolicy`, `cloudfront:GetResponseHeadersPolicy`,
   `cloudfront:UpdateResponseHeadersPolicy` and `cloudfront:DeleteResponseHeadersPolicy`
   on `*` alongside the existing CloudFront actions. The environment plan
   can run before the foundation apply. Verify the grant before enabling
   the policy. For DR, confirm the recovery caller has these permissions
   in the primary account before recovery. The recovery root also declares
   the deploy role. Resolve any overlap with foundation state and existing
   global CloudFront resources before applying it.
2. **Deploy web first.** Infrastructure runs before the frontend in
   `deploy.yml`. Leave `analytics_recording_gate` false until the new web
   client is live in each environment. Verify that accepted sessions use
   `openjii_analytics_consent_dev` in dev and `openjii_analytics_consent` in
   production. Leave several days between the web release and enabling the
   switch so older tabs can refresh. A tab with only the old cookie gets
   403 on every recording upload until reload, even after earlier acceptance.
   The SDK does not retry those uploads.
3. **Enable and verify the edge.** Test the switch in dev first. Change it in
   `env/prod/lab.auto.tfvars.json` and `env/dr/analytics.auto.tfvars.json`
   together under `infrastructure/`. Update the reviewed default assertions
   with the approved change. The recovery configuration follows production
   when applied separately. For production use `deploy_app=none` with
   infrastructure enabled. Wait for distribution propagation. Inspect the
   live client's effective `sessionRecording.endpoint` from PostHog remote
   config (default `/s/`). Use a synthetic session to confirm the client
   actually sends recording POSTs to `/ingest/s/` or a path below it. On
   both hosts verify that a missing cookie gets 403 on that path and only
   one accepted choice forwards a recording POST. Stop if the client uses
   a different endpoint. Remote config can change without an SDK release.
   Check that responses, including errors and static assets, contain no
   upstream `Set-Cookie`. Compare Lab's WAF counts for `ingest-rate`,
   `public-rate` and `auth-rate` from the same test address. Confirm that
   uploads count only toward the ingest limit and that sign-in still works.
   Keep the Lab key off if any check fails.
4. **Review masking and notices.** Require the built Lab replay test in
   `apps/lab/e2e/accessibility.spec.ts` from `pnpm --filter lab test:a11y`
   on isolated synthetic data. Check every page and role, including titles,
   inputs and network URLs. Require the positive controls. Record the
   project's masking, retention and deletion settings. Approve the notices,
   feature checks and handling of client addresses. Leave cookieless hashing
   off. The tests cannot approve these decisions.
5. **Release the key.** Only after gate 13, set `lab_analytics` true in the
   production stage file at `live`. Do not override it at apply time.
   Confirm the dev root has applied the shared project's URL list and
   insight filters from the same commit. If the roots use different commits,
   the toolbar and heatmap URL list can differ from the live deployment
   without affecting ingestion or granting a key. Check that the only new
   application URL is `https://lab.openjii.org`. Apply production infrastructure with
   `deploy_app=none`, then roll `deploy_app=lab` at that revision. Only
   Lab's web task gets the existing public project key as `POSTHOG_KEY`.
   Confirm acceptance, withdrawal and a Lab event tagged `service=lab`.
   Confirm the web dashboards exclude it.

**On each SDK update**, repeat step 3 against the live configuration and
the actual recording request. Check the effective endpoint, HTTP method,
path and missing-cookie refusal before accepting the update. The gate
checks a preference. It does not authenticate anyone. Non-canonical paths
and non-POST methods pass without the consent check.

To withdraw approval, set `lab_analytics` false, apply the project and
production changes and roll Lab again. Verify the new task has no key.
Keep the edge checks on. If an edge rollback is necessary, first withdraw
the key, then revert the production and DR switches together. That rollback
also removes the explicit response cookie protection. Already loaded clients
may need a refresh, and withdrawing a key cannot recall delivered data.
