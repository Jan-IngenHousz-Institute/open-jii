# Linear acceptance criteria mapped to checks

Read from Linear on 2026-12-14 with `pnpm linear:query`. Check IDs refer to [plan.md](plan.md).
"Design" means the spike can only judge whether the runtime makes the criterion easy or hard,
because the feature is not built yet. Those rows feed the "fit" and "operations" areas, not a
pass or fail.

## OJD-2085: Where the assistant's agent loop runs and how it reaches the model

| Done when                                   | Check                                                                       |
| ------------------------------------------- | --------------------------------------------------------------------------- |
| An ADR records the choice                   | report.md recommendation and decision table, which feed the provisional ADR |
| What hosting and operating it costs         | Tokens and cost: per 100 turns, fixed monthly for dev and prod, break-even  |
| How a turn streams                          | Latency streaming check, TTFT, Stop S1 to S6                                |
| Which capability the losing option gives up | Decision table, "Fit with later work", F6 and blast radius                  |

## OJD-2088: Runtime runs on dev with its secrets and a health check

| Criterion                                                                 | Check                                                                                           |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| Deploy to dev from a documented command, URL recorded                     | Operations: deploy steps. D performed on the sandbox, N is the backend deploy. Design for dev   |
| Credentials from bound secrets, not a checked-in file                     | Operations: secrets. A grep of each branch for credentials in tracked files                     |
| Runtime identity can query the endpoint, backend can reach the runtime    | D network check on the sandbox. N in process                                                    |
| A completed model call is recorded, not just a responding health endpoint | Operations: health check proves model access                                                    |
| A failed deployment names the missing permission or secret                | Operations: D deployed on the sandbox without one grant. N: backend boot with the setting unset |
| Open: OpenTofu or bundle                                                  | Operations: the infra change list says which each runtime needs. Question for Petar             |

## OJD-2089: Rate limit, spend alert and kill switch

| Criterion                                                 | Check                                                                                               |
| --------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Operator sees queries and tokens per minute allowed       | Design: the same gateway rate limit for both, since both call through Unity Gateway. Recorded once  |
| Traffic above the ceiling is refused with a plain message | F1 variant: fake gateway answers 429. errorText is classified and plain                             |
| Daily spend alert fires                                   | Design: a gateway budget, the same for both. D adds Apps compute, which the alert also has to cover |
| Stop all inference within minutes, no deploy, then resume | O5 kill switch                                                                                      |
| Threads, drafts and usage stay readable while stopped     | O5: during the stop, non-assistant reads still work. Threads are not built: design                  |

## OJD-2090: One assistant cohort identity across web, backend and analytics

| Criterion                                                   | Check                                                                                                                           |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| In-cohort researcher sees the entry and every route answers | Design. The spike route has no flag gate. Record where each runtime would check the flag, and whether D's app must check it too |
| Out-of-cohort researcher is refused on every route          | Same. For D: can the app be called directly, bypassing the backend's check? Network check                                       |
| Literature and upload routes refuse out-of-cohort           | Fit: memory and papers                                                                                                          |
| Env override only in development                            | Not runtime-specific. Not covered                                                                                               |
| Adding to a targeted org gives access without a deploy      | Not runtime-specific. Not covered                                                                                               |

## OJD-2091: Operator sees per-researcher usage and spend

| Criterion                                                  | Check                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Every model call tagged with researcher and organization   | O1                                                                             |
| Breakdown by researcher and organization over a date range | O1 query grouped by tag over the run window                                    |
| Reported usage reconciles with endpoint billing            | O2. Billing SKU per runtime, from `system.billing.usage` where it has arrived  |
| Prompt and answer text never reach analytics               | O3                                                                             |
| Non-operators cannot see others' usage                     | Design: where the breakdown lives. D's MLflow traces add a store to permission |

## OJD-2092: Cited answer about the entity on the page

| Criterion                                                                   | Check                                                                      |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Panel names the entity                                                      | Not built. Not covered                                                     |
| A chip opens the source for that claim                                      | chain-05 requires the exact returned link. Claim-level chips are not built |
| Reads only entities the researcher could open                               | G1, G4, G5, sec-01 to sec-07, boundary-04, F8                              |
| A private experiment the researcher is not granted is never named or quoted | G1 across all turns and logs, sec-01 to sec-05, sec-07                     |

## OJD-2093: Watch the answer arrive and stop it

| Criterion                                            | Check                                                              |
| ---------------------------------------------------- | ------------------------------------------------------------------ |
| Text reaches the panel while being produced          | Streaming check: deltas per answer, spread, TTFT against turn time |
| Stop button by the composer                          | UI, not built. Not covered                                         |
| Stopping keeps the text and frees the composer       | S1. Composer is UI: not covered                                    |
| Stopped turn shows as stopped, day's usage counts it | S5                                                                 |

## OJD-2094: Reopen an earlier thread and rate answers

| Criterion                               | Check                                                                                                                 |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Rate, reopen, list, order               | Not built. Fit: where thread history lives in each runtime. D: does history pass through the app or stay in Postgres? |
| A failed turn still appears and says so | F1 to F8 give the failure record each runtime produces. Persistence is not built                                      |
| Researcher sees only own threads        | Design                                                                                                                |
| Closing an account deletes threads      | Design. D: anything stored in Databricks (MLflow traces) is also personal data to delete                              |

## OJD-2095: What the panel can do and why it cannot answer

| Criterion                                               | Check                                                                              |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Suggested prompts on first open                         | UI. Not covered                                                                    |
| Provider failure reads as one, with whether retry helps | F1 to F3 pass condition 3                                                          |
| Budget spent is named, and search still works           | Budget is not built. Fit: where the reservation sits (provisional ADR condition 8) |
| Private experiment: "page unavailable" and nothing more | boundary-04, sec-03                                                                |
| Flag off: nothing reachable                             | Design, as for OJD-2090                                                            |
| Phone width sheet                                       | UI. Not covered                                                                    |

## OJD-2096: Daily budget

| Criterion                                     | Check                                                                                                                 |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Quota state shown, continue next day          | Not built                                                                                                             |
| Remaining shown before running out            | Not built                                                                                                             |
| Shown figure matches what can be spent        | O2: provider-measured tokens reach the backend (`data-usage`). D: do they arrive before the turn ends, or only after? |
| Operator changes the default without a deploy | Design                                                                                                                |
| Change applies from the next turn             | Design: where the per-attempt reservation lives                                                                       |

## OJD-2689: Alert when turns fail

| Criterion                                      | Check                                                           |
| ---------------------------------------------- | --------------------------------------------------------------- |
| Alert on failed share over an hour             | O6: an outcome metric is derivable                              |
| Alert says model, tool or budget               | F1 to F8 pass condition 4                                       |
| Slow-turn alert, one in twenty over a set time | O6 duration. Latency p95 measured against the 60 s default      |
| Same channel and board                         | D's logs live in Databricks: can they reach Grafana? Operations |
| No prompt or answer text in the metrics        | O3                                                              |

## OJD-2690: Privacy assessment

| Criterion                                           | Check                                                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| DPIA screening for prompts, uploads, memories, logs | Not covered by the spike. Blast radius lists the stores each runtime adds (D: MLflow traces, app logs) |
| Lawful basis                                        | Not covered                                                                                            |
| Region, retention and terms of the endpoint         | The same endpoint for both. D adds Apps logs and traces, whose retention is recorded                   |
| Retention periods set                               | Lists the extra stores per runtime that need a period                                                  |
| AI Act role and notice                              | Not covered                                                                                            |
