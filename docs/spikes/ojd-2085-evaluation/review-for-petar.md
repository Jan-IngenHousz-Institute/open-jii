# OJD-2085: what to review, in order

The evaluation recommends running the read pilot on the in-process Nest loop (N), with five
conditions. [report.md](report.md) has the evidence. Six decisions below need your answer before
the pilot ticket is cut.

## Branches and commits

| What                                   | Branch                                    | Commit                                                                                                                       |
| -------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| N, Nest AI loop                        | `spike/nestjs-ai-agent-loop`              | `a87a86361` (head). Runtime code as evaluated at `5ffa29d26`; contract at `b43e298a6`, `cce8a2c60`, `81a8a7ac7`, `5ffa29d26` |
| D, Python agent on Agent Runtime       | `spike/ojd-2085-databricks-agent-runtime` | `6beb0278a`. Cherry-picked into the evaluation as `ed7f1fa52`, `fa1a72dae`, `4763b9c69`                                       |
| Evaluation (plan, harness, results)    | `spike/ojd-2085-evaluation`               | Plan `853db4f22`, harness `c79810259`, N merged at `837e2cb16`, glue `af6e2db6d`, probes `a20e1a3c7`, then the results commit  |

All three are local. Nothing is pushed.

## Review order

1. **[plan.md](plan.md)**, the criteria fixed before any result. Read "Decision rule" first. The
   report does not change it.
2. **[report.md](report.md)**: "Recommendation", "Decision table", then "Weighted scorecard"
   and "Scores the Agent Bricks facts moved". This gives you the verdict and the arithmetic.
3. **The two security-relevant code paths.**
   - N: the session check in `apps/backend/src/test/assistant.module.ts`. It is verified once per
     request. This is report condition 1 and failure F8b.
   - D: `apps/backend/src/mcp/assistant-grant.ts` and the `panel_` branch in
     `better-auth-token.verifier.ts`. Check the grant's TTL, resource, scope and in-process map.
4. **D's agent error handling**: `apps/assistant-agent/agent/agent.py`. Any tool error raises,
   which accounts for 10 of D's 19 task failures.
5. **Raw evidence**, if a number looks wrong: `results/run1/turns.jsonl`, `probes.jsonl`,
   `paid-stop.jsonl`, `wire.json`, `scan.jsonl`, `summary.json` and `results/ledger.json`.
6. **The harness**, if you doubt a grade: `harness/lib/grade.mjs` and `harness/score.mjs`.
   Two grader rules misfire on both runtimes: the typographic apostrophe and the decimal comma.
   The report shows the results both ways.

## Reproduce

Everything runs on loopback against disposable containers. Never `pnpm db:setup`, and never
prune podman volumes. Use Node 26 from nvm.

```bash
# Score an existing run (no services, no spend)
node docs/spikes/ojd-2085-evaluation/harness/score.mjs docs/spikes/ojd-2085-evaluation/results/run1

# Harness self-test (no services, no spend)
node docs/spikes/ojd-2085-evaluation/harness/selftest.mjs
```

For a new run:

1. Start your own Postgres and ClickHouse containers on free loopback ports and apply the
   migrations. Use names of your own, and remove them afterwards with `podman rm -fv <name>`.
2. Seed with `harness/seed.mjs` and `harness/seed-store.mjs`.
3. Run `harness/flag-stub.mjs` and point `POSTHOG_HOST` at it.
4. Start the backend through `apps/backend/src/test/eval-main.ts`, and D's agent with `uv run`
   in `apps/assistant-agent`.
5. Run `harness/preflight.mjs`, then `harness/probes.mjs` against `harness/fake-gateway.mjs`,
   which costs nothing.
6. For paid turns, run `harness/run.mjs --ledger results/ledger.json` with `--profile sandbox`
   credentials only. The ledger refuses a turn that would pass USD 20. Every turn waits for a
   1-minute load under 32 and records it.

`harness/README.md` has the flags. Heavy jobs go through
`flock $HOME/.cache/openjii-heavy.lock` with vitest capped at `--maxWorkers=4`.

## Open risks

- **Revocation in N.** A revoked session keeps reading for the rest of the turn. The fix is
  small: check the session before each tool call. It is condition 1.
- **Error classes and causes.** Neither runtime tells the researcher or the operator whether the
  model, a tool or the budget failed. This blocks OJD-2095 and OJD-2689 on either runtime.
- **No kill switch** on either. On D, the only lever is `external-agent-access`, which also cuts
  external MCP clients.
- **Fixed cost of D** is estimated from an unconfirmed SKU, because the sandbox billing table has
  no Apps rows. The estimate is about USD 284 per environment per month.
- **Deployed D was never exercised end to end.** There was no authenticated turn, no backend
  service-principal call, and no Stop through the Apps proxy. D's deployed behaviour is inferred
  from local runs and one unauthenticated App.
- **Agent Bricks Beta parts.** The CLI, managed sessions, managed memory and Sandbox are Beta.
  Sessions and memory are not on the region page for `eu-central-1`. Memory history keeps prior
  versions, and it is unclear whether deletion purges them.
- **Concurrency.** Every run was sequential. Neither runtime was tested with researchers in
  parallel.

## Questions you must answer

1. **Pilot runtime.** Do you accept N for the read pilot, with conditions 1 to 5 of the report as
   the pilot's entry criteria?
2. **Revocation bar.** Is a check before every tool call enough, or do you want a stream-level
   cut-off when a session is revoked mid-answer?
3. **Durable runs for writes.** Must a write turn survive a process restart or an approval wait
   of more than a few minutes? If yes, choose: build a run store in the backend, or reopen D on
   Agent Bricks' Runtime Store and `@app.recover`.
4. **Memory location.** Confirm memory stays in Postgres, in-app only. If managed memory is ever
   considered, the store is its security boundary, so it would need a store per researcher or a
   design that never shares one. Erasure would need an answer first.
5. **Kill switch scope.** Should the in-app kill switch (O5) be separate from
   `external-agent-access`, as the report assumes?
6. **Grader fixes.** May the next evaluation fold the typographic apostrophe and accept a
   decimal comma? This phase kept the rules as fixed and reported both ways.
