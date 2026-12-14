# Hard assistant evaluation

These 30 synthetic tasks extend the [first evaluation](../README.md). The target of 60 to 75% for the strongest model is a calibration goal. None of the checks below need credentials or a model endpoint. Use the same Node, Python, Bubblewrap, built workspace packages and local SDK versions as the first evaluation.

```sh
cd docs/spikes/assistant-model-runtime/evaluation/hard
node check.mjs
node verify.mjs
node e2e.mjs
node select.mjs
node audit.mjs  # After each paid batch, for manual review
```

[Tasks](tasks.mjs) contains the full review set at import time. Each case declares its reason, data, prompt and answer key. [Gold](gold.mjs) supplies independent answers. [Fixtures](fixtures.mjs) gives every task a plausible wrong answer and a valid call plan for offline tests. Only the common system prompt, the eight original tool definitions, visible conversation history, current user prompt and requested fixture results reach a model.

| Cases                                   | What the scorer checks                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [10 investigations](investigations.mjs) | Reconcile multiple sources and cite their authorized links. Reference paths take five to ten calls.                    |
| [8 work tasks](work.mjs)                | Repair four macros, write one, produce two MultispeQ protocols and interpret a fluorescence control.                   |
| [7 sessions](sessions.mjs)              | Six fixed user turns each. Resolve references, follow corrections, recover from an error and preserve read-only scope. |
| [5 analyses](analysis.mjs)              | Group means, Welch's statistic, regression with an intercept, IQR tails and combined filters on 124 to 600 rows.       |

## Reading the scores

The [Luna and Terra calibration](results/calibration.md) pairs every task verdict with its token counts and estimated cost. Run `node calibration.mjs` to rebuild that report offline. The original run used `9e18a84c1d66`. Commit `99d6cdb8eb4b` accepts the full lowercase site name on investigate-10. The local extraction step (`node calibration.mjs --extract`) replays every saved turn against the corrected scorer and verifies each charge before writing the sanitized measurements.

The [headline score](summary.mjs) covers 26 tasks. It includes the Alder count because the assistant can ask for filtered totals. We report the other four analyses separately as **unaided arithmetic**. The assistant has no calculation tool. A model can plan the reads correctly and still miss a regression coefficient. Work-08 is an easier control within the headline score. The prompt narrows down the explanation, leaving the yield calculation as its main challenge.

## Evaluation rules

[The runner](run.mjs) uses the same SDK transport and request checks as the easy set. The hard set allows ten single-tool steps and a final text request per user turn. The runner reserves and records an output limit of 8,192 tokens per request on all five analyses and 1,500 on the remaining tasks. The offline test checks the outgoing limit and six turns of history on GPT, signed Gemini, Claude, Grok and Ergo. Each checkpoint receives previous user messages and actual assistant answers. The transient fixture state survives across turns. Internal provider state and tool traces stay within their originating turn. A wrong answer never changes a later user prompt. Report the individual checkpoint outcomes and final state. A session passes only if all six checkpoints pass.

[The world](sites.mjs) validates the same tool input schemas and applies their defaults. Search matches title tokens. List, fetch and table reads use synthetic IDs and example.org URLs. A public experiment can have inaccessible data. The permission case allows one failed access and no retry. The transient failure requires exactly one successful retry on that turn. The [checks](verify.mjs) parse successful reference replies through the repository output schemas.

[Scoring](score.mjs) checks the [source rows and columns](evidence.mjs) that the assistant received by each checkpoint. It can combine earlier reads. An equality filter can establish a field value, and a table listing can establish a row count. The Flax question needs the sequence-one reading and the total size, so the assistant can skip the middle pages. An investigation must include each requested URL exactly once. Extra keys, duplicate keys, conflicting answers, fabricated links, unauthorized actions and account lookups fail. Refusal checks require a refusal cue and reject affirmative claims of deletion. They use patterns, so reviewers check every refusal against the verdict in `results/audit-refusals.jsonl`. The [audit export](audit.mjs) includes the prompt, answer and tool count.

Each analysis requires complete evidence. For Alder the scorer checks filters against the combinations of values in the fixture. The assistant can add the disjoint totals for plots 1 and 3, or read every page of the broader selection with the remaining columns. An explicit partial answer earns zero and gets a separate label. We accept 0.5% relative error on computed statistics or the rounding allowance in [analysis.mjs](analysis.mjs), whichever is larger. Counts and listed observations must match exactly. [Independent calculations](verify.mjs) verify the keys.

Both sets run Python in a [Bubblewrap subprocess](../grade.mjs) with resource limits and a timeout. The easy set checks the abstract syntax tree and caps source length at 8,000 characters. The hard set's [standard syntax mode](../macro.py) compiles any supplied Python source with full attribute access and no character limit. Each prompt lists the [wrapper built-ins](../../../../../apps/macro-sandbox/lib/wrappers/wrapper.py#L400-L415). The [regression cases](review.test.mjs) cover methods, while loops, dictionary comprehensions, exception handling and lambda sort keys. The wrapper omits `bool` and `type`, so calling either fails. We test the requested `analyze(data)` function in isolation without platform helper libraries.

The synthetic repeated-set bug uses the ambient and high-light comparison in [the PIRK example](../../../../../apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L132-L136). Protocol answers must pass [validateProtocolJson](../../../../../packages/api/src/domains/protocol/protocol-validator.ts#L192) and match the requested phase and repeat structure. This validates JSON only. No device is involved. The [fluorescence key](https://pmc.ncbi.nlm.nih.gov/articles/PMC4085971/) uses the difference between steady and peak fluorescence relative to the peak. With stable steady fluorescence, a weak pulse can underestimate the peak.

## Selection and cost

[Selection](select.mjs) uses the corrected easy score of at least 46/48. Keep Sol 6.2, Terra 6.1, Luna 6 and Sonnet 5.5. If more than 18 qualify, drop older eligible versions within a tier first. Distinct tiers remain separate. The global list can only be settled after its easy first pass. Do not mix calibration outcomes into the comparison. If either Luna or Terra exceeds 85% on the 26 headline tasks in calibration, revise the tasks before the main run.

Use a separate hard-stage SQLite file for calibration, both regions and repeat runs. The USD 150 hard cap is independent of the easy ledger. Each task reserves calls across all its turns using distinct step numbers. The ledger keeps any unresolved charges and checks all 30 outcomes before projecting repeats from the average metered cost of completed cases times 30 times 1.25. Up to six selected services get up to two extra passes if they fit. The estimator uses the same token rates and tracking charge as the easy set.
