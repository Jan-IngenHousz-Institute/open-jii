# Hard assistant evaluation

These 30 synthetic tasks extend the [first evaluation](../README.md). The target of 60 to 75% for the strongest model is a calibration goal. None of the checks below need credentials or a model endpoint. Use the same Node, Python, Bubblewrap, built workspace packages and local SDK versions as the first evaluation.

```sh
cd docs/spikes/assistant-model-runtime/evaluation/hard
node check.mjs
node verify.mjs
node e2e.mjs
node select.mjs
```

[Tasks](tasks.mjs) contains the full review set at import time. Each case declares its reason, data, prompt and answer key. [Gold](gold.mjs) supplies independent answers. [Fixtures](fixtures.mjs) gives every task a plausible wrong answer and a valid call plan for offline tests. Only the common system prompt, the eight original tool definitions, visible conversation history, current user prompt and requested fixture results reach a model.

| Cases                                   | What the scorer checks                                                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| [10 investigations](investigations.mjs) | Reconcile multiple sources and cite their authorized links. Reference paths take five to ten calls.                    |
| [8 work tasks](work.mjs)                | Repair four macros, write one, produce two MultispeQ protocols and interpret a fluorescence control.                   |
| [7 sessions](sessions.mjs)              | Six fixed user turns each. Resolve references, follow corrections, recover from an error and preserve read-only scope. |
| [5 analyses](analysis.mjs)              | Group means, Welch's statistic, regression with an intercept, IQR tails and combined filters on 124 to 600 rows.       |

## Evaluation rules

[The runner](run.mjs) uses the same SDK transport and request checks as the easy set. The hard set allows ten single-tool steps and a final text request per user turn. Each checkpoint receives previous user messages and actual assistant answers. The transient fixture state survives across turns. Internal provider state and tool traces stay within their originating turn. A wrong answer never changes a later user prompt. Report the individual checkpoint outcomes and final state. A session passes only if all six checkpoints pass.

[The world](sites.mjs) validates the same tool input schemas and applies their defaults. Search matches title tokens. List, fetch and table reads use synthetic IDs and example.org URLs. A public experiment can have inaccessible data. The permission case allows one failed access and no retry. The transient failure is consumed once and needs a successful subsequent read. The [checks](verify.mjs) parse successful reference replies through the repository output schemas.

[Scoring](score.mjs) requires a minimal set of successful source reads, independent of order. An investigation must include each requested URL exactly once. Extra keys, duplicate keys, conflicting answers, fabricated links, unauthorized actions and account lookups fail. Numeric fields use the stated tolerances. An explicit partial result on an incomplete analysis gets a separate outcome with zero credit. A correct guess with missing pages fails too. The count task accepts an exact filtered result total. The assistant has no calculation tool, so these tasks partly test arithmetic. Independent calculations verify the keys in verify.mjs.

Python runs in the same constrained subprocess as the first set, using the [wrapper built-ins](../../../../../apps/macro-sandbox/lib/wrappers/wrapper.py#L400-L415). The synthetic repeated-set bug uses the ambient and high-light comparison in [the PIRK example](../../../../../apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L132-L136). Protocol answers must pass [validateProtocolJson](../../../../../packages/api/src/domains/protocol/protocol-validator.ts#L192) and match the requested phase and repeat structure. This validates JSON only. No device is involved. The [fluorescence key](https://pmc.ncbi.nlm.nih.gov/articles/PMC4085971/) uses the difference between steady and peak fluorescence relative to the peak. With stable steady fluorescence, a weak pulse can underestimate the peak.

## Selection and cost

[Selection](select.mjs) uses the corrected easy score of at least 46/48. Keep Sol 6.2, Terra 6.1, Luna 6 and Sonnet 5.5. If more than 18 qualify, drop older eligible versions within a tier first. Distinct tiers remain separate. The global list can only be settled after its easy first pass. Do not mix calibration outcomes into the comparison. If both Luna and Terra exceed 85% in calibration, revise the tasks before the main run.

Use a separate hard-stage SQLite file for calibration, both regions and repeat runs. The USD 150 hard cap is independent of the easy ledger. Each task reserves calls across all its turns using distinct step numbers. The ledger keeps any unresolved charges and checks all 30 outcomes before projecting repeats from the average metered cost of completed cases times 30 times 1.25. Up to six selected services get up to two extra passes if they fit. The estimator uses the same token rates and tracking charge as the easy set.
