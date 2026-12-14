# Can Nest AI run the openJII assistant?

**Adopt with conditions.** Nest AI 1.0.0 can run the interactive loop in the existing backend.
It ran all eight MCP reads under a real Better Auth test session, called both sandbox models
through Databricks and streamed a tool result into TanStack's chat client. Start with explicitly selected
reads. Before enabling writes, define how a worker reestablishes a researcher's authority after
a restart. Before opening paid access, reserve budget across concurrent runs.

Evidence for OJD-2085, 2026-12-14, on `spike/nestjs-ai-agent-loop` from `17cbe8022`.
This branch is disposable. The [assistant controller](../../../apps/backend/src/test/assistant.module.ts)
loads only in local development and tests. The paid checks used synthetic accounts and fixtures.
The comparison panel sends real tool results to the model. Use disposable data only.

## 1. Upgrade

On Node 26.13.1 and Nest 12.6.3, `@nestjs/mcp` 0.0.5 to 1.0.0 needed no MCP source changes.
At `c08e5e0b9` all **65 existing MCP module tests passed** with the new packages installed.
The two MCP SDK packages stayed at 2.4.0. AI, workflows and resilience are 1.0.0, Nest testing
was already 12.6.3 and the lockfile resolves `ai` to 7.1.5. At the two-read checkpoint,
the module passed 69 tests and the MCP and session guard run passed 217 across nine files.
The failures below came from invoking tools in the new execution context.

## 2. One method per read

[UserTools](../../../apps/backend/src/users/presentation/user.tools.ts) and
[ExperimentTools](../../../apps/backend/src/experiments/presentation/experiment.tools.ts)
stack `@AgentFunction` and `@Tool` on the same methods. Each reuses the registry name,
description and Zod input. The methods still validate their outputs. MCP retains OAuth scopes.
Spreading the whole registry entry into the agent decorator would also require `caller.scopes`,
which a browser session does not supply.

[McpCaller](../../../apps/backend/src/mcp/mcp-caller.ts) distinguishes agent context by
`toolCallId`. It reads `request.user.id` there and the verified `authInfo.extra.userId` for MCP.
Both paths check the GUID and reload the open account. There is no fallback to a cookie on MCP.

In [mcp.module.spec.ts](../../../apps/backend/src/mcp/mcp.module.spec.ts), "runs both agent
reads as the signed-in researcher through SessionGuard" creates two private experiments with
different owners. A real test email OTP session supplied the cookie. The harness delegates
session lookup to Better Auth. One lookup covered both reads. The result contained the correct
id and email and exactly one experiment. The same HTTP request without a session returned 401.
The existing conflicting-cookie test still chose the MCP token's owner.

## 3. Authentication and authorization

`caller: { request }` carries the original request, but the unmodified guard failed.
`@thallesp/nestjs-better-auth` 2.8.0 treated argument zero, the model's input, as an HTTP
request. Session lookup failed and the adapter tried to read `UNAUTHORIZED` from an undefined
error mapping. Our global filter then threw `response.status is not a function`, hiding the cause.

[SessionGuard](../../../apps/backend/src/common/guards/session.guard.ts) now reads the request
via `AiExecutionContext` and requires matching user and session ids. The HTTP guard has already
authenticated this server-owned request. The [error filter](../../../apps/backend/src/common/modules/analytics/services/errors/error-reporting.filter.ts)
rethrows agent errors for Nest AI to translate. "rejects agent calls without an authenticated
request" checks refusals for a missing caller and a job with only `caller.user`.

**No automatic denial for missing `@Can()`.** This backend has its own authorization module
and no `@nestjs/authorization`. The paper function ran without a policy. Nest AI checks declared
scopes and invokes registered guards. openJII must require an explicit policy on each offered
function, adapt `CanAccessGuard` to read agent input and retain domain visibility checks.
A trusted worker needs a separate way to reload its principal and recheck permissions.
Never reconstruct a request from model or client data.

## 4. Agent-only boundary

"runs an agent-only function without Can and keeps it out of MCP tools/list" calls
`list_papers` successfully and queries the authenticated MCP client in the same app.
The returned list contains both shared reads and excludes the paper function.
MCP discovery requires its own decorator. Keep the model's tool list explicit too.

## 5. Approval across restart

[assistant-approval.spec.ts](../../../apps/backend/src/mcp/assistant-approval.spec.ts)
runs "resumes after a Nest restart to approve a pending write" and its reject case.
`AiAgents.run` with `approve: ["save_note"]` suspended with one pending input and zero
writes. The test closed Nest and the database connection, then built a fresh module, model,
store and connection. It recovered the key with `pendingApprovals`. Approval ran the fake
write once with a nonempty idempotency key. Rejection ran it zero times and passed the
reason to the model. Both completed with no pending approval and one model call on each
side of restart. The worker used manual `drain()`. This tests journal replay at a wait.
Crashes during an external side effect remain untested. The isolated workflow module has no HTTP guards.

The default in-memory store loses state on process exit. The test reused the existing test
Postgres instance through `PostgresWorkflowStore` and `fromDrizzle`, with no new service.
First boot used `migrate: true`, second boot used `false`. A catalog query confirmed migration
version 1. The seven tables in `nest_workflows_spike` are `instances`, `journal`, `waits`, `signals`,
`schedules`, `rate_limits` and `migrations`. Production defaults to `nest_workflows` and disables
automatic migration. Generate a reviewed custom migration with
`PostgresWorkflowStore.migrationSql({ statementBreakpoints: true })` and register the store
through `WorkflowStorage` before starting workers.

## 6. Reproduce without a model

`FakeModel` scripts the tool turns. `callTool` exercises the real discovery and guard path,
including a valid account read and a rejected page number of zero. The web session and
MCP tests need disposable databases. We used fresh loopback-only containers with the
repository's Postgres 15 and ClickHouse 25.8.33.6 images, isolated ports, the repository
migrations and the test store reader. Point the test database and store settings only at
those fresh containers. The harness clears test rows.

```sh
export PATH="$HOME/.nvm/versions/node/v26.13.1/bin:$PATH"
pnpm install
pnpm build:packages
# Only with fresh disposable containers and the test store settings exported.
test -n "$DATABASE_URL" && test -n "$CLICKHOUSE_TEST_PORT" || exit 1
pnpm --filter database exec drizzle-kit migrate
pnpm --filter database exec tsx scripts/reset-store.ts
pnpm --filter backend exec vitest run src/mcp/mcp.module.spec.ts
pnpm --filter backend exec vitest run src/mcp/ src/common/guards/session.guard.spec.ts
pnpm --filter backend check-types
```

The last Vitest command includes the module suite. Use the first Vitest command at
`c08e5e0b9` for the upgrade baseline. Backend type checking and ESLint on changed TypeScript
passed. Repeated runs use unique email addresses to stay independent of OTP rate limits.

## 7. Paid sandbox evidence

[assistant-gateway.mjs](../../../apps/backend/scripts/assistant-gateway.mjs) registers concrete
provider objects and calls `AiService.generateText`. Both models called `count_samples` once
and answered 37. The fetch wrapper checks the route, model, output limit and
`Databricks-Ai-Gateway-Request-Tags` header with run, model, task and turn.

- `createOpenAI().responses` sent `system.ai.gpt-6-2-sol` to `/ai-gateway/mlflow/v1/responses`
  with medium reasoning, `store: false`, `reasoning.encrypted_content` included, parallel tools
  disabled and no previous response id. A simple prompt produced zero reasoning items, so the
  assertion stopped before request two. Asking for a plot calculation first produced one.
  In both completed runs the wrapper compared the encrypted strings in memory and found the
  same item in request two. No manual reinsertion was needed.
- `createAnthropic().messages` sent `system.ai.claude-sonnet-5-5` to
  `/ai-gateway/anthropic/v1/messages` with adaptive thinking and medium effort.

Both models cost USD 2.199967 per million input tokens and 10.999989 per million output tokens
in the evaluation's regional price snapshot. These are usage estimates, before invoice reconciliation.

| Run              | Model  | Step   |     Input |  Output |                USD |
| ---------------- | ------ | ------ | --------: | ------: | -----------------: |
| Simple prompt    | Sol    | Tool   |       130 |      14 |     0.000439995556 |
| First complete   | Sonnet | Tool   |       382 |      25 |     0.001115387119 |
| First complete   | Sonnet | Answer |       420 |       3 |     0.000956986107 |
| First complete   | Sol    | Tool   |       192 |     110 |     0.001632392454 |
| First complete   | Sol    | Answer |       318 |       5 |     0.000754589451 |
| Final            | Sol    | Tool   |       192 |      94 |     0.001456392630 |
| Final            | Sol    | Answer |       302 |       5 |     0.000719389979 |
| Final            | Sonnet | Tool   |       382 |      25 |     0.001115387119 |
| Final            | Sonnet | Answer |       420 |       3 |     0.000956986107 |
| **All reported** |        |        | **2,738** | **284** | **0.009147506522** |

The final paired run cost USD 0.004248155835. Three earlier requests using catalog keys
instead of the `service` field returned 403 with no usage. The script kept their reservations.
Total measured cost plus retained reservations reached USD 0.154669196759 of the USD 1 cap.

The script locks a ledger in the worktree's Git directory, limits each model to two requests
with 1,024 output tokens each and disables retries and fallback. Before sending, it reserves
the serialized byte count plus 16,384 tokens of input headroom and the full output allowance.
It replaces that reservation only after validating `onUsage` against the rates. Missing usage
blocks the next step. This conservative input estimate applies to this bounded text fixture.

The following command spends money. It requires the evaluation checkout beside this worktree,
including its private launcher for sandbox verification, its `evaluation/models.json` and
a signed-in sandbox CLI. Only the sandbox profile is used.

```sh
node apps/backend/scripts/assistant-gateway.mjs --paid ../spike-assistant-model-runtime
```

## 8. TanStack streaming

"streams a tool step and answer to TanStack ChatClient through fromChatTransport" posts to
the Nest controller over HTTP in Node. `AiService.streamText().toUIMessageStream()`
produces SDK chunks. `createUIMessageStreamResponse` encodes them as SSE. The React package reexports `ChatClient` from `@tanstack/ai-client`.
Its connection is `fromChatTransport(new DefaultChatTransport({ api }))`, using
`@tanstack/ai-vercel-compat` 0.1.0 and `ai` 7.1.5. With React bindings 1.4.0 and client 1.5.0
the final assistant message contained the `who_am_i` tool call, its output and the text "Signed in".
No custom parser or browser was involved. Reconnect and durable approval events remain untested.

## 9. Monthly budget sketch

Use a Postgres row keyed by researcher and UTC month. Atomically reserve a conservative
input and output allowance before each outbound request, including retries and resumed steps.
Refuse a reservation if spent plus outstanding reservations plus the new amount exceeds the
limit. Store the price version and a unique run, step and attempt identifier. Settle once per
attempt using reported usage and release the difference. Keep ambiguous charges reserved
until reconciliation. Use opaque request tags to match the gateway records.

In 1.0.0, `AiService.report` calls listeners without awaiting them and logs listener errors.
`runtime/agent-loop.js` checks the accumulated call budget before the next step. A step can
overshoot, and an unpriced model counts as free. Require prices, enforce reservations outside
the callback and retain the per-run limit as a second check.

## Production work

1. Pin and test the dependency upgrade separately. Register a server-side allowlist of priced gateway providers and tools.
2. Add explicit agent policies, denied-access tests and safe tool error reporting. Restrict which account and experiment fields can reach a provider.
3. Ship a workflow migration and worker lifecycle. Set journal encryption, access and retention rules. Reauthorize the actor and approver, expire pending decisions and deduplicate writes by idempotency key.
4. Implement reservation and settlement transactions. Test races, failed requests, duplicate reports and billing reconciliation.
5. Define the authenticated chat and approval contracts, persist history and test cancellation and resume across reconnects and adapter upgrades.

## OJD-2085 comparison contract

Both runtime choices and the evaluator use the same authenticated `POST /assistant-spike/stream`.
Send a Better Auth session cookie and `Content-Type: application/json`. The
[shared schema](../../../packages/api/src/domains/assistant/assistant-spike.schema.ts)
rejects extra fields. Only `message` is required. After trimming it must contain 1 to 16,000
characters. Optional `threadId` is 1 to 128 trimmed characters for correlation only. Every
request starts a fresh turn. Optional `runtime` is `nest` (default) or `databricks`.

```json
{ "message": "List my experiments", "runtime": "nest" }
```

A successful response is HTTP 200 with `Content-Type: text/event-stream`,
`x-vercel-ai-ui-message-stream: v1` and a generated `X-Assistant-Turn-Id`. Each SSE event
is `data: <JSON>` followed by a blank line. The final event is `data: [DONE]`.
The chunks follow the AI SDK UI message stream format.

- `start`, optional `start-step` and `finish-step` around each step.
- Text uses `text-start`, `text-delta` and `text-end` with the same `id`. Each delta carries `delta`.
- Tools can stream arguments via `tool-input-start` and `tool-input-delta`. A
  `tool-input-available` carries `toolCallId`, `toolName` and `input`. Match the id to
  `tool-output-available` with `output` or `tool-output-error` with `errorText`.
- Before `finish`, a transient `{"type":"data-usage","transient":true,"data":{"inputTokens":42,"outputTokens":8}}`
  reports turn totals. An unavailable count is `null`. These numbers illustrate the shape.
- A stream failure sends `{"type":"error","errorText":"An error occurred."}` and ends.
  Disconnecting cancels the turn. No final event is guaranteed on a closed connection.
- Before streaming, invalid requests return 400, unauthenticated calls 401, missing membership
  403 and an unavailable runtime 503. The Nest-only branch returns 503 for Databricks.
  The comparison branch supplies `DatabricksRuntime` through `AssistantModule.register(...providers)`.

The backend imports the module in development only. In tests use
`TestHarness.App.setup({ extraImports: [AssistantModule] })`. With `NODE_ENV=test`,
`ASSISTANT_TEST_MODEL_BASE_URL` accepts a numeric IPv4 loopback HTTP address with port and
optional path. The provider appends `/responses` and sends a dummy key only.
`ASSISTANT_TEST_TOOL_STATUS` may be 401 or 403 to deny tool execution in tests.

## Running the comparison

Use Node 26 and build the workspace packages first. Start the backend and web app in local
development with an isolated database and a disposable signed-in researcher. Open
`/[locale]/platform/assistant-spike`. The [page](../../../apps/web/app/[locale]/platform/assistant-spike/page.tsx)
returns 404 outside development. There is no feature flag in this spike. Choose a runtime
and send a question. The [panel](../../../apps/web/app/[locale]/platform/assistant-spike/assistant-panel.tsx)
renders one turn, showing tool names, completion, failures and text as it arrives. Stop leaves
the received text visible and frees the composer. Sending again replaces that turn.

**Nest calls cost money.** [AssistantModel](../../../apps/backend/src/test/assistant-model.ts)
checks the sandbox CLI profile against the private launcher in the sibling
`spike-assistant-model-runtime` checkout. It sends `system.ai.gpt-6-2-sol` through Responses
at medium effort with storage and parallel tools off, encrypted reasoning included, at most
five steps and 1,024 output tokens per step. No retry or fallback. TestHarness normally
allows only loopback HTTP. A paid harness must also allow the verified sandbox destination
in nock. Never forward a real key to the test proxy.

The server supplies `researcher_id`, `organization_id` and `turn_id` in
`Databricks-Ai-Gateway-Request-Tags` on each request. It checks the active organization
against current memberships, using personal membership only when no active one is selected.
The HTTP guard verifies the session once. Each read reloads the open account and uses the
existing domain access checks. Revoking a session mid-turn does not force another cookie lookup.

The offered reads are `who_am_i`, `list_experiments`, `search`, `fetch`, `list_experiment_tables`,
`read_experiment_rows`, `find_operation` and `call_operation`. Search and fetch give the agent
structured data directly. MCP retains its resource links. The paper fixture is absent from
the offered reads.

### Stop and accounting

Look for `Assistant turn` and the response's `X-Assistant-Turn-Id` value in the backend log.
`AssistantTurns` records the generated turn id, status (`completed`, `failed` or `stopped`),
duration, tool names and reported input and output tokens. It omits question, answer,
tool arguments and results. A handled tool error can still end in a completed answer.
No OTel exporter or durable conversation store is installed.

A premature response close aborts the model stream and tool invocation. Read code propagates
the signal through the serving store and internal operation dispatch. The development module
[wraps postgres.js](../../../apps/backend/src/test/assistant-queries.ts) to cancel in-flight
queries belonging to the turn. Drizzle hides the driver's cancel handle. Replace this shared
client wrapper with a supported cancellable query path before shipping. The tests prove local
cancellation. They cannot establish when a remote provider stops billing.

Provider finish events supply usage before a tool might block. Nest's `onUsage` also reports
the step, so the turn counts each step once. A stop preserves measured steps. Missing totals
stay null if no step reported. The worktree-local USD 10 ledger at
`git rev-parse --git-path assistant-panel-usd` reserves the serialized request byte count
plus 16,384 input tokens and the full output allowance before sending. Maximum request size
is 262,144 bytes. Missing usage keeps that reservation. This local file cannot coordinate
budgets across worktrees or replicas.

### Evidence at the comparison checkpoint

The paid smoke used a temporary HTTP test with an empty experiment list and synthetic session.
The request asked the model to call `list_experiments` once and answer with the count.
The instrumented turn returned HTTP 200, streamed the tool and usage event, logged the
completed turn and exposed no encrypted reasoning. Its two provider steps measured as follows.

| Sol step | Input | Output |            USD |
| -------- | ----: | -----: | -------------: |
| Tool     | 1,664 |     16 | 0.003836744912 |
| Answer   | 1,729 |      5 | 0.003858742888 |
| Turn     | 3,393 |     21 | 0.007695487800 |

The two sandbox turns together settled USD 0.015390975600. Two earlier requests blocked
locally by nock retained USD 0.134550297112 in reservations. The comparison ledger reached
USD 0.149941272712. Including section 7, **total measured spend was USD 0.024538482122**.
The evaluator runs separately. The rates above estimate spend from usage, pending billing reconciliation.

The model-free checks use the isolated stores from section 6.

- `pnpm --filter backend exec vitest run src/mcp/ src/common/guards/session.guard.spec.ts`
  passed 224 tests across nine files, including 76 in the MCP module.
  In `mcp.module.spec.ts`, "executes every offered read through the shared providers" checks
  all eight tool results. "offers the eight reads" checks identity and usage across steps.
  "sends a tagged Sol request" checks the actual outgoing body, dummy key, tags and redacted
  503 response. "denies a tool" exercises 401 and 403. "aborts model inference" checks
  the abort signal and stopped record. "cancels the active Postgres tool query" observes
  a running query, disconnects, sees the query fail and checks that no second model call ran.
- `pnpm --filter web exec vitest run assistant-panel.test.tsx` passed five React tests
  with HTTP stream fixtures for both runtimes, Stop, a turn failure and a tool failure.
  Only the Nest route ran live on this branch. Databricks Apps integration belongs to
  the companion branch.
- `pnpm --filter backend build`, both apps' `check-types` and ESLint on changed files passed.

## What each ticket needs on Nest

| Ticket   | Remaining work                                                                                                                                                                                                                                                                      |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OJD-2088 | Deploy the loop with the dev backend. Bind secrets to the OJD-1887 identity, agree grant ownership with Petar and document the deploy command and endpoint. Record a real model call as the health check. Name missing permission or secret on failure.                             |
| OJD-2089 | Show gateway QPM and TPM ceilings and return a clear refusal above them. Add a daily spend alert and an operator switch to stop and restore inference within minutes without a deploy. Keep threads, drafts and usage readable.                                                     |
| OJD-2090 | Evaluate one organization cohort consistently in browser, web server and backend, including literature and upload routes. Support zero and full rollout and membership changes without deploy. Restrict overrides to development.                                                   |
| OJD-2091 | Reconcile the per-call tags and provider counts against gateway billing. Give operators a PostHog view by researcher, organization and date with requests, errors, tokens and costs. Keep content out of analytics.                                                                 |
| OJD-2093 | Move streaming and Stop into the gated panel. Persist partial text and stopped status, count the turn and reconcile missing usage. Verify disconnects through deployed proxies and cancel all downstream reads.                                                                     |
| OJD-2094 | Store owner-scoped threads in Postgres with titles, last activity, ordered messages, failures and answer ratings. Enforce ownership on every read and write. Delete on account closure under the OJD-2690 retention policy.                                                         |
| OJD-2095 | Suggest supported prompts and map typed failures to provider retry, daily limit or page-access guidance with search alternatives. Hide every entry point when disabled. Add a dismissible phone sheet.                                                                              |
| OJD-2096 | Apply section 9 reservations per researcher per day. Show remaining spendable budget before exhaustion, reset the next day and read the operator's current default on the next turn without deploying.                                                                              |
| OJD-2689 | Count failures by model, tool and budget cause. Alert through the existing channel on hourly failure share and slow turns. Start with the proposed 10% and 60-second p95 thresholds, send recovery notices and include the result in daily reporting. Exclude content from metrics. |
