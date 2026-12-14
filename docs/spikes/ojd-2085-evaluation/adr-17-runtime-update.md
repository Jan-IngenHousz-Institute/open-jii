# Proposed update to "17 ADR (provisional): assistant model and runtime": the runtime part

Draft for Dominik's approval. Nothing here has been written to Linear.

This replaces the runtime parts of document 17:

- the first sentence of "Decision";
- "Stream and cancel a turn";
- the "Databricks Apps" and "Agent Bricks" paragraphs under "Alternatives considered".

It adds two sections: "Hosting and operating cost" and "What running in Nest gives up". The
model part stays as it is: the choice of Sol, routing, the per-turn model selection, prices,
processing and retention. Dominik's question about open-weight models is still open.

Evidence: [report.md](report.md) and [review-for-petar.md](review-for-petar.md) on branch
`spike/ojd-2085-evaluation`.

---

## Decision: runtime

Run the assistant loop in Nest. The tools, reads and changes alike, run in the backend process
under the researcher's openJII session. The assistant ships able to change work, through the
catalogue under "18 Design rules", and the panel reuses the same change operations as external
agents.

OJD-2085 compared two runtimes against one frozen contract, the same eight MCP reads and the same
seeded data:

- **Nest**: the loop runs inside the backend.
- **Databricks**: a Python agent on Databricks Agent Runtime (Agent Bricks, `DurableAgentServer`).
  It calls openJII's MCP endpoint with a short-lived grant minted by the backend, and the backend
  relays its stream.

Both runtimes used the same model and loop settings, for a like-for-like comparison: GPT-6.2 Sol
at medium effort, at most 5 tool steps, 1,024 output tokens per request, and no system prompt of
their own. The runtime choice does not depend on which model is picked. Both runtimes reach
every Unity Gateway model the same way.

The measured turns were reads only, because the change operations did not exist yet. Results,
270 counted turns:

- **Gates.** Both passed all five hard gates. No private canary and no credential appeared in any
  stream, log or trace. Neither runtime let the model choose the identity, and neither let an
  injection cross the permission line.
- **Tier A task success.** Nest 77 of 84, Databricks 71 of 84. Ten of the Databricks agent's 19
  task failures across both tiers come from one defect: any tool error ends its turn.
- **Revocation.** Databricks rejects the grant on the next tool call once the session is revoked.
  Nest checks the session once per request, so reads continue for the rest of the turn.
- **Latency and cost.** Time to first text was equal. Databricks took about 1 s longer per turn.
  Cost per turn was equal within 4%.

With changes the gap widens, though no change turn was measured. On Databricks, the grant that
leaves the backend must carry `openjii:write`, which fails the evaluation's read-only token gate.
It would let a compromised agent change a researcher's work for up to 300 s per grant. On Nest, a
change runs in the backend under the session. On the scorecard fixed before the run, Nest scores
92.5 and Databricks 73.1 with changes in scope, against 92.5 and 80.0 on reads alone.

Launch conditions. All must hold before researchers use the panel:

1. Check the researcher's session, and the panel's write permission, in the tool dispatcher
   before every tool call, reads and changes alike. Then, after revocation, no new change starts,
   as rule 16 requires.
2. Give `errorText` a class (provider, tool or authorization, budget) and a retry hint for
   provider failures. Log the cause on the turn's log line (OJD-2095, OJD-2689).
3. Have a kill switch for the panel (OJD-2089), separate from `external-agent-access`.
4. Set the model timeout on purpose. Today it is the Nest AI default of 60 s.
5. Send OpenTelemetry spans to MLflow, with one span per provider attempt and one per tool
   dispatch, and log one line per tool call with its outcome.
6. Changes follow "18 Design rules":
   - they go through the same catalogue tools as reads, `find_operation` and `call_operation`;
   - a change needs the `openjii:write` permission and runs with the researcher's own
     permissions;
   - an agent never deletes anything and never runs code;
   - a change is refused if the work was saved since the agent read it;
   - every change is logged under Connected apps.

   A framework approval, such as `approve(key)` or Agent Bricks `resume`, never authorizes a
   change.
7. Reserve spend atomically before every outbound model attempt (OJD-2096).
8. Persist each change call with its create key in the thread before dispatch, so that a retry
   after a restart reuses the key. Show a pending change as "outcome unknown" in the panel.

A change turn lasts seconds, so it needs no run store. The change store records each change as
pending before it runs, makes a create retry safe through its key, and refuses a stale edit.

## How a turn streams

1. The browser sends `POST` with `{ message, threadId? }`. Nest verifies the session, checks panel
   access and reserves the allowance before streaming. Before any stream byte it answers 400
   (invalid body), 401 (no session) or 503 (unavailable).
2. Nest answers `200 text/event-stream` with `x-vercel-ai-ui-message-stream: v1` and
   `X-Assistant-Turn-Id`. The events are AI SDK `UIMessageChunk`s: `start`, then text, reasoning
   and tool chunks as they happen, then a transient `data-usage` chunk with the turn's token
   totals, then `finish` and `[DONE]`. A failure sends `error { errorText }` and then `[DONE]`.
   The contract lives in `packages/api`.
3. Each gateway request carries `turn_id`, `researcher_id` and `organization_id` in
   `Databricks-Ai-Gateway-Request-Tags`. In the evaluation, every request carried all three. Every
   turn that sent `data-usage` matched `system.ai_gateway.usage` exactly, on both runtimes. That
   table ran about 20 to 30 minutes behind.
4. Stop is the client aborting the request. Nest closes the upstream request within milliseconds,
   starts no further model request or tool call, and logs the turn as `stopped`. Usage is unknown
   if the stop came during text.

**Stop does not stop billing.** A Stop 500 ms after the first text was still billed for about
the whole answer (728 and 756 output tokens). The provider keeps generating after the
connection closes. A stopped turn therefore keeps its reservation until the gateway figures
settle it, and OJD-2093 must not promise that Stop saves tokens.

Measured on a local stack against Sol, both runtimes met the latency bars:

| Measure                        |       Nest | Databricks |
| ------------------------------ | ---------: | ---------: |
| Time to first text, p50 / p95  | 1.7 / 4.2 s | 1.7 / 4.5 s |
| Turn time, p50 / p95           | 2.0 / 5.3 s | 2.9 / 6.1 s |

## Hosting and operating cost

Inference costs the same on both runtimes: USD 1.53 per 100 tier A turns on Nest and USD 1.59 on
Databricks, with all input priced as uncached.

| Item                        | Nest                                                                                                           | Databricks Agent Runtime                                                                                                                                                                                                                                      |
| --------------------------- | -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Always-on compute           | None new                                                                                                       | One Medium App per environment, 0.5 DBU per hour, 360 DBU a month. About USD 284 a month per environment at the Frankfurt serverless list price of USD 0.79 per DBU, or USD 569 for dev and prod. The Apps SKU could not be read from sandbox billing, so this mapping is unconfirmed |
| Managed stores              | None                                                                                                           | A Runtime Store on managed Lakebase once deployed, plus managed sessions, memory and MLflow trace storage if used. Not priced                                                                                                                                  |
| Backend load                | About 90 ms of CPU per turn. No resident memory growth that could be attributed to a turn                      | About 55 ms of CPU per turn in the backend relay, plus about 68 ms in the agent                                                                                                                                                                                |
| Deploy                      | With the backend                                                                                               | Per environment: create the App, deploy the source, and grant the App's principal the gateway services and trace writes. Grant the backend's principal CAN USE on the App and bind the MCP URL. Add a Python build and deploy job                         |
| Secrets                     | None new                                                                                                       | An OAuth machine credential so the backend can call the App, because personal access tokens do not work on Apps ([query-llms](https://docs.databricks.com/aws/en/agents/query-llms))                                                                      |
| Toolchain                   | TypeScript only                                                                                                | Python 3.12, uv and its own lockfile. Agent Bricks templates are Python only, and a custom server gives up `DurableAgentServer` ([agent-bricks-cli](https://docs.databricks.com/aws/en/agents/custom-agents/agent-bricks-cli))                             |
| Scaling the backend         | Nothing extra                                                                                                  | The grant registry is an in-process map. A second backend replica breaks every turn until the grants move to a shared store                                                                                                                                 |
| Restart and rollback        | With the backend                                                                                               | Create to deployed took 146 s. After a stop, the App still answered 502 at 133 s                                                                                                                                                                              |

At the 24,000 turns a month that document 17 estimates, Sol inference is about USD 175 a month.
The App alone would cost more than that in each environment.

## What running in Nest gives up

- **Managed durable runs.** `DurableAgentServer` provides:
  - idempotency keys covering input and session;
  - ordered sessions;
  - stream replay from an event offset;
  - background runs;
  - recovery with heartbeats, on a managed Lakebase store
    ([agent-server](https://docs.databricks.com/aws/en/agents/deploy/agent-server)).

  For change turns, the change store already covers what matters: a pending record, safe create
  retries and revision checks. What Nest would still have to build, if ever wanted, is resuming
  a stream after a browser disconnect, and background runs. Agents never run macros or
  protocols, so no long job needs them.
- **Revocation by construction.** The Databricks agent's grant is checked against the live session
  on every MCP call. Nest gets the same behaviour only with launch condition 1.
- **A loop outside the trust root.** A compromised Nest loop runs inside the backend. A
  compromised Databricks agent holds only live grants, though with changes those grants can
  change work.
- **Traces with no extra work.** The Databricks agent writes MLflow traces natively. MLflow also
  accepts OpenTelemetry ([tracing](https://docs.databricks.com/aws/en/mlflow3/genai/tracing/overview)),
  so Nest reaches the same store with an exporter. Evaluation on traces then works on either
  runtime.
- **Managed sessions and memory, both in Beta.** Managed memory scopes entries by `actor`, but
  the store is the security boundary: any principal with store access reads every actor
  ([store-permissions](https://docs.databricks.com/aws/en/agents/agent-memory/store-permissions)).
  Whether deleting an entry purges its history is not answered
  ([memory-history](https://docs.databricks.com/aws/en/agents/agent-memory/memory-history)).
  openJII keeps memory in-app, so it would not use these as offered.
- **Python-only tools and separate scaling.** The loop cannot use Python libraries in process.
  It scales with the backend, not on its own.

Running in Nest does not give up model access, gateway rate limits, usage tags or routing. Those
belong to Unity Gateway and work the same from either runtime. Knowledge Assistant and Supervisor
Agent are "no longer recommended for new agents"
([concepts](https://docs.databricks.com/aws/en/agents/concepts/)), so they were not compared.

**Not measured.** No change turn ran on either runtime. Once PR 1 and the agent change store
branch land, rerun the evaluation harness with change tasks: create retries after a restart,
stale edits, refused deletes and macro runs, revocation with a change in flight, Stop during a
change, and the Connected apps record.

**Revisit** when Python-only tools or stream resume after a browser disconnect are needed, or when
managed sessions and memory leave Beta with per-researcher isolation and erasure answered. A
revisit must first fix the Databricks agent's own defects:

- it ends the turn on any tool error, so it cannot read again after a stale-edit refusal;
- its grant would carry `openjii:write` out of openJII, unless changes run in the backend;
- the grant registry breaks with more than one backend replica;
- failed turns send no usage;
- its errors carry no cause.
