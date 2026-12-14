# OJD-2085. Can the assistant run on Databricks Apps?

14 December 2026. **Yes, with a routable MCP endpoint and a grant that every backend replica can verify.** A Python agent used a real local Better Auth session to read experiments over MCP and streamed the answer to the comparison panel. A sandbox App reached dev and streamed model output. We could not run the whole authenticated MCP turn across those two environments.

Keep the [provisional Nest choice](../nestjs-ai-agent-loop/README.md) for the read pilot. Neither tool authorization nor stateless model calls require the loop to live inside Databricks. Nest avoids a second deployment, an extra network round trip for every read and a new authorization grant. Python gives us native MLflow spans and access to AgentKit's invocation machinery. Reconsider that trade if we need managed recovery or Python-only tools. Packaged instructions can live beside either loop.

## What ran

- [Backend](../../../apps/backend/src/test/databricks-runtime.ts) and [panel](../../../apps/web/app/%5Blocale%5D/platform/assistant-spike/assistant-panel.tsx) use the [same contract](../../../packages/api/src/domains/assistant/assistant-spike.schema.ts) as Nest. An isolated Postgres instance held synthetic users. An OTP session signed in the test researcher. The test flag receiver enabled external agent access.
- The [server](../../../apps/assistant-agent/runtime/main.py) follows the [AgentKit server template](https://docs.databricks.com/aws/en/agents/deploy/agent-server) from `databricks-agentbricks` 0.13.0, generated with `init --framework openai --disable-chat-app`. It registers a foreground hook on `DurableAgentServer`. The [loop](../../../apps/assistant-agent/agent/agent.py) uses the Responses wire API directly for usage, request tags and cancellation. The experiment used one worker with an in-memory Runtime Store. It provisions no Lakebase, managed session store or memory store.
- The agent initializes a fresh MCP client per turn. It offers the eight [catalogue](../../../packages/mcp/src/tool-registry.ts) reads with their live schemas, rejecting batches and names outside the list. The prompt has no system preamble. Sol 6.2 runs at medium effort through `/ai-gateway/mlflow/v1/responses`, with 1,024 output tokens per call, at most five calls without fallback, no SDK retries and parallel tools off. Each step sends history, including returned encrypted reasoning, in order. The browser never carries a continuation.
- The local transport and Chromium runs each asked for one `list_experiments` read and a sentence reporting the count. Chromium mounted the real React panel with a temporary same-origin test proxy and an in-memory session. It displayed the completed tool and a 32-character answer. This did not exercise the full Next.js login shell. Other reads were available but did not run in these paid turns.

### Timing and cost ledger

Times in seconds start at the client. First text means the first nonempty model delta, excluding headers, tool events and reasoning. End includes consuming the stream. Each local run started a fresh Python process before the clock started. The sample is too small for a percentile or a comparison between rows with different workloads.

| Run               | First text |        End |     Deltas | Calls |  Input | Output |        USD |
| ----------------- | ---------: | ---------: | ---------: | ----: | -----: | -----: | ---------: |
| Local transport 1 |      3.014 |      3.092 |          7 |     2 |  3,406 |     27 | 0.00779009 |
| Local transport 2 |      3.086 |      3.327 |         11 |     2 |  3,406 |     31 | 0.00783409 |
| Local transport 3 |      2.718 |      2.940 |          7 |     2 |  3,406 |     27 | 0.00779009 |
| Local Chromium    | unrecorded | unrecorded | unrecorded |     2 |  3,406 |     27 | 0.00779009 |
| App probe 1       |      2.346 |      3.701 |          9 |     1 |     13 |     13 | 0.00017160 |
| App probe 2       |      0.769 |      1.921 |          8 |     1 |     13 |     12 | 0.00016060 |
| Total             |            |            |            |    10 | 13,650 |    137 | 0.03153655 |

The ledger uses reported counts and the 14 December Frankfurt rate card from the model spike, USD 2.199967 per million input tokens and 10.999989 per million output tokens for `system.ai.gpt-6-2-sol`. This is a list-price estimate. We did not query a billing warehouse. Each [reservation](../../../apps/assistant-agent/agent/ledger.py) covers serialized bytes plus 16,384 input tokens of headroom and the full output limit. A missing count leaves the hold in place. The final code splits the USD 10 ceiling into USD 9 local and USD 1 deployed. SQLite protects one ledger only. Redeploying loses the App ledger. Track cumulative spend separately across deployments.

Cold provisioning from create to compute ACTIVE took 151.616 s. Snapshot deployment added 24.080 s, for **175.696 s to deployment success**. This measures a new App, not a restart. The stop request went out at 181.504 s and stop finished by 221.444 s. At [0.5 DBU per hour for Medium](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/compute-size), the whole interval would cost 0.03076 DBU, or 360 DBU per continuously running 30-day month per environment. Actual billable seconds remain unknown. Managed stores would add cost.

### What the sandbox proved

Dev's [OAuth metadata](https://api.dev.openjii.org/.well-known/oauth-authorization-server/api/v1/auth) advertised client ID metadata documents and no registration endpoint. There was no approved public client. We did not publish one. The local opaque grant belongs to the local issuer and cannot authenticate to dev.

A disposable deployment added a measurement hook to the invocation adapter. It fetched [dev MCP discovery](https://api.dev.openjii.org/.well-known/oauth-protected-resource/mcp), read the test account's own organizations via REST with a temporary API key, then asked Sol for a sentence about clouds with no tools. The REST response never entered the prompt. Both network reads returned HTTP 200 on both runs. The API key travelled only in a request header and went only to the dev REST read. It never served as an MCP token. The incoming caller used sandbox CLI OAuth. The App's own service principal called the gateway without extra grants. No backend service principal was available for that hop in this test.

The measurement hook stays out of the shipped agent. We stopped and deleted the App, verified its absence and removed its workspace source. The test key revocation and sign-out returned 200. The disposable inbox was deleted. The dev test account remains. No production service was used.

## Identity and cancellation

1. Nest verifies the browser session, rejects API-key sessions, checks organization membership and selects the active or personal organization. It creates a fresh turn UUID. The researcher and organization IDs go into [gateway request tags](https://docs.databricks.com/aws/en/ai-gateway/usage-tracking) with the turn ID. These tags attribute cost. They confer no access.
2. [Better Auth configuration](../../../packages/auth/src/server.ts) enables authorization codes and refresh tokens. In `@better-auth/oauth-provider` 1.7.30, `oauth2Token` exchanges a supported grant. It has no configured session-to-user-token grant. Skipping consent still requires an authorization exchange, and a client credential has no researcher subject. The configured access lifetime is 15 minutes. A generic signed JWT alone would still pass signature verification after revocation.
3. The [first-party grant](../../../apps/backend/src/mcp/assistant-grant.ts) uses 32 random bytes. Nest keeps a SHA-256 digest and a live session lookup. The MCP verifier binds it to client `openjii-assistant`, the configured MCP resource and only `openjii:read`. Expiry is the earlier of session expiry and five minutes. Each verification checks the database session. Normal MCP account and resource checks still apply. The relay removes the grant on completion, failure or Stop. No refresh or consent step exists.
4. The remote relay calls the App with backend service-principal OAuth in Authorization. It sends the grant separately in `X-OpenJII-MCP-Token`. Loopback omits App OAuth. The adapter holds the grant in memory for that POST only and sends it as a bearer only to the configured MCP URL. The Runtime Store receives application input and events, including text and read results. MLflow receives manual spans with timing, model, status, counts and turn ID. Synchronous export fixed dropped spans on process exit. We verified a root, two model spans and one tool span with no input or output fields. Earlier runs lacked confirmed trace storage.
5. The relay strips runtime lifecycle and intermediate usage events, then sends validated AI SDK v1 SSE chunks. It retains completed step counts on interruption. A final transient `data-usage` carries totals. Stop closes the App fetch and revokes the grant. Closing the App stream cancels the Python task and active HTTP clients. The local hanging-model test observed the upstream socket close. In-flight SQL and provider billing may continue. We did not measure a deployed proxy disconnect.

### Failure modes

- A two-second grant expired during simulated inference. The read failed, no result reached the panel, no second model call ran and the stream ended with an error. Session deletion and explicit revocation also invalidated grants. Disabling external agent access disables this path.
- A missing App or invalid transport returns 503 before streaming. After headers, unavailable tools, malformed responses, timeout or provider failure produce a bounded error. There is a 120-second Python timeout and a 130-second relay timeout. A transport abort may prevent any terminal event.
- Terra 6.1 fallback is opt-in via `ASSISTANT_TERRA_FALLBACK=1`. A 429 or 5xx before streaming permits one Terra attempt for that step. We tested 429 with a fixture and left fallback off for paid runs. A partial response never triggers replay.
- App restarts lose live grants and turn state. The adapter rejects duplicate IDs, status reads, background execution and event replay. In-memory invocation records and admitted IDs grow for the life of the process. Do not enable managed recovery until stored content, retention, authorization on resume and duplicate effects have owners.

## Work before dev and production

Use a separate App, backend principal and restricted trace destination per environment. Grant the backend [CAN USE](https://docs.databricks.com/aws/en/dev-tools/databricks-apps/permissions) on that App only. Grant the App access to the approved [gateway services](https://docs.databricks.com/aws/en/ai-gateway/model-services/) and trace writes. Bind the environment's MCP URL, allow outbound HTTPS to it and test unbuffered SSE through both proxies. The spike accepts only loopback locally and dev MCP on Apps. Add shared grant storage with atomic expiry and revocation before scaling Nest. Restrict App callers, redact custom headers at every hop and agree how much tool output can leave openJII. Keep the platform cookie inside openJII.

| Ticket   | Work on this runtime                                                                                                                                                                    |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| OJD-2088 | Deploy the App, configure model access and trace storage, and run a real backend-principal invocation with an authorized MCP read. Add a readiness check independent of paid inference. |
| OJD-2089 | Apply gateway rate and spend limits to the App principal and both destinations. Check a live kill switch before each attempt. Account for App compute separately.                       |
| OJD-2090 | Evaluate the same organization cohort in web and Nest before minting. Decide how the panel behaves when external MCP access is off.                                                     |
| OJD-2091 | Reconcile every attempt by turn, researcher and organization tags in the gateway usage table. Record actual destination, rate version and missing usage.                                |
| OJD-2093 | Verify Stop through deployed proxies, preserve partial text and persist stopped status. Reconcile calls still running at disconnect.                                                    |
| OJD-2094 | Keep owner-scoped threads, failed messages, ratings, pagination and account deletion in openJII. Supply bounded history on later turns.                                                 |
| OJD-2095 | Map model, budget, cohort and resource failures to distinct safe reasons. Add first-use prompts and the mobile sheet in web.                                                            |
| OJD-2096 | Reserve the daily allowance in Postgres before admission. Pin the operator setting for the turn and settle measured usage, including cancellations.                                     |
| OJD-2689 | Emit one turn outcome at the relay with stage and duration. Add failure-share and p95 alerts, plus App availability and cold-start visibility. Keep text out of metrics.                |

## Reproduce

Use Node 26.13.1 and Python 3.12. The integration harness clears test rows. Point `DATABASE_URL` only at a fresh isolated loopback Postgres database and set the test store URL and port to isolated values. The test does not query ClickHouse.

```sh
pnpm build:packages
pnpm --filter database exec drizzle-kit migrate
(cd apps/assistant-agent && uv sync --frozen --python 3.12 && uv run pytest -q)
ASSISTANT_INTEGRATION=1 pnpm --filter backend exec vitest run src/test/databricks-runtime.spec.ts
```

The default model fixture runs locally. Adding `ASSISTANT_PAID=sandbox` spends money on the signed-in test turn through the sandbox profile. The integration test puts the ledger and traces in the worktree Git directory. To run against a separate development backend, enable the MCP flag, set `ASSISTANT_APP_URL=http://127.0.0.1:8301` in Nest and run the following from `apps/assistant-agent` with an absolute ledger path. The model override accepts only a loopback test server and sends no gateway credential.

```sh
PORT=8301 ASSISTANT_MCP_URL=http://127.0.0.1:3020/mcp \
  ASSISTANT_LEDGER="$PWD/local.db" MLFLOW_TRACKING_URI="sqlite:///$PWD/local-traces.db" \
  ASSISTANT_GATEWAY_URL=http://127.0.0.1:8302/v1 uv run start-server
```

Use the development page `/en-US/platform/assistant-spike` and select Databricks. For live inference omit the override and explicitly enable paid sandbox calls. The test-only grant lifetime override is `ASSISTANT_TOKEN_TTL_SECONDS` from 1 to 300.

For a new sandbox check, stage only tracked app sources, the manifests and the lockfile. Enable paid calls in the disposable App configuration, never put a researcher credential there. Use unique names and a new private workspace directory. The [Apps CLI](https://docs.databricks.com/aws/en/dev-tools/cli/reference/apps-commands) deploys the AgentKit server directly so the test avoids provisioning persistent stores. The normal invocation needs a valid dev OAuth bearer for MCP. The diagnostic REST probe above was a separate, temporary measurement.

```sh
databricks workspace import-dir "$STAGE" "$SOURCE" --profile sandbox
databricks apps create "$APP" --compute-size MEDIUM --profile sandbox
databricks apps deploy "$APP" --source-code-path "$SOURCE" --mode SNAPSHOT --profile sandbox
# Measure, then clean up even on failure.
databricks apps stop "$APP" --profile sandbox
databricks apps delete "$APP" --profile sandbox
databricks workspace delete "$SOURCE" --recursive --profile sandbox
```
