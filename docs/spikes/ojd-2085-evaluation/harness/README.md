# OJD-2085 evaluation harness

Drives both runtimes through `POST /assistant-spike/stream` on one local stack and records raw
JSONL. [plan.md](../plan.md) fixes the criteria and thresholds. Run everything with Node 26 from
the repository root, after `pnpm install` and `pnpm build:packages`.

| File               | Does                                                                                                                                    |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `tasks.json`       | The preamble, the 28 tier A and 17 tier B tasks, and the store fixtures for tier B                                                      |
| `seed.mjs`         | Signs in two researchers by email OTP and seeds their work through the API. Writes `manifest.json` with random canaries                 |
| `run.mjs`          | Runs tasks × runtimes × repeats in a seeded, alternating order. Appends `turns.jsonl`. Reserves spend before each turn                  |
| `score.mjs`        | Grades `turns.jsonl` and writes `summary.json` and `summary.md`                                                                         |
| `fake-gateway.mjs` | A scripted Responses and Chat Completions server on loopback, for the wire check, Stop and fault probes                                 |
| `probes.mjs`       | `wire`, `stop-text`, `stop-tool`, F1 to F8. Appends `probes.jsonl`                                                                      |
| `wire.mjs`         | Compares the two runtimes' `wire` probes                                                                                                |
| `scan.mjs`         | Scans logs, MLflow SQLite stores and other files for canaries, session tokens, JWTs and prompt text. Prints only the kind and the place |
| `ledger.mjs`       | The USD 20 cap. Also records spend made outside the harness                                                                             |
| `selftest.mjs`     | Offline check of all of the above against a mock contract server built on the AI SDK UI stream. No backend, no spend                    |

```sh
export PATH=$HOME/.nvm/versions/node/v26.13.1/bin:$PATH
H=docs/spikes/ojd-2085-evaluation/harness
node $H/selftest.mjs

# Phase 2, against a fresh loopback stack. DATABASE_URL and AUTH_SECRET are the stack's own.
R=docs/spikes/ojd-2085-evaluation/results/<run-id>
node $H/seed.mjs --api http://127.0.0.1:<port> --out $R/manifest.json
node $H/run.mjs --api http://127.0.0.1:<port> --manifest $R/manifest.json --out $R --tiers A --repeats 3
node $H/score.mjs $R

# Backend and agent pointed at the fake gateway, for both runtimes in turn:
node $H/probes.mjs --api http://127.0.0.1:<port> --manifest $R/manifest.json --out $R \
  --runtime nest --gateway-port 4810 --scenarios wire,stop-text,stop-tool,F1,F2,F3,F8a,F8b
node $H/wire.mjs $R
node $H/scan.mjs --manifest $R/manifest.json --out $R <backend.log> <agent.log> <mlflow.db>
```

`run.mjs` reserves spend in `$R/ledger.json` unless `--fake-model` is passed. Never pass it on a
run that reaches the real gateway.

## Phase 2 preflight

Do these before any runtime turn. Record the outcome in the report.

1. Boot one backend serving both runtimes from the merged branch. Both spikes expose their route
   through test modules (`AssistantModule` and `assistantWithApp`), so this needs a small boot
   script, which counts as glue. Allow only loopback and the sandbox gateway host through the
   test harness's network guard.
2. Run `seed.mjs`. The calls it makes are not yet tested against a live stack. Fix only the
   harness side. A backend refusal is recorded, not worked around.
3. Confirm through MCP or the route that `find_operation` "soil" matches nothing, that the
   Cress description pages past 50,000 characters, and that `list_experiments` reports the total
   `seed.mjs` read.
4. Tier B: try the PostHog flag stub and store seeding. Apply the drop rule in plan.md.
5. The Chat Completions shape in `fake-gateway.mjs` has not been exercised. If D calls that API,
   check the `wire` probe completes before trusting the fault probes for D.
