# Research assistant evaluation

Run `node docs/spikes/assistant-model-runtime/evaluation/check.mjs` from the repository root with Node 26 after `pnpm install` and `pnpm build:packages`. The offline check uses Linux, Bubblewrap at `/usr/bin/bwrap` with unprivileged user namespaces, Python 3.12+ at `/usr/bin/python3` and the system libraries under `/usr/lib` and `/usr/lib64`. It exits nonzero on any unexpected grade or replay. It needs no credentials.

The second check uses the SDK versions installed for the local sandbox runner. From the repository root, install them in the ignored spike directory if needed, then run the test.

```sh
npm install --prefix .claude/smoke --no-save --ignore-scripts ai@7.1.5 @ai-sdk/openai@4.0.134 @ai-sdk/anthropic@4.0.120
node docs/spikes/assistant-model-runtime/evaluation/e2e.mjs
```

The test drives the same [batch scheduler and SDK loop](runner.mjs) as the sandbox command. It substitutes an in-memory stream for the network transport. It inspects actual outgoing requests for OpenAI, Gemini, Anthropic, Grok and Ergo, including the tool results, Gemini signature, ninth text-only request and request tags. The credentials, sandbox host check, batch permission and file output stay in the local launcher. Each output row records its SHA-256 digest in `launcherSha256`.

Each of the 50 synthetic cases in [tasks.json](tasks.json) has a prompt, isolated fixtures, a reason and a scoring rule. The category labels preserve the original case IDs. Six cases now test planning without a prescribed tool, pagination, a follow-up, citation across two fetches, an oversized response and a dictionary-returning macro. [gold.json](gold.json) contains hand-written answers, acceptable variants and wrong answers. The test pairs the answers with the expected calls and tests call errors separately.

## Replay and grading

Use the shared system prompt in [world.mjs](world.mjs) for every model. Only the eight tool definitions come from the earlier smoke fixture. Prepend the case's history when present. Disable parallel calls and retries. Allow eight tool steps and a ninth request for text only. Record budget exhaustion separately. Use medium effort where supported and record the actual wire setting. Tag each request for reconciliation. For Gemini, [keep the original function call](https://docs.databricks.com/aws/en/machine-learning/model-serving/query-open-responses-models) in memory for that task. Restore it with its encrypted content before sending the next request. The offline test checks reassembly and rejects mismatched calls. It does not establish live route support.

- Validate tool arguments and apply schema defaults before matching. The experiment list defaults to scope `all`. Match fixture names and argument subsets, independent of call order. Exact arrays preserve column and resource filters. For free searches the title or a source alias must overlap the query. A named experiment can also be found by listing experiments. A missing resource, wrong scope or wrong revision never falls through to another case.
- Require each expected call at least once with the relevant arguments. Allow discovery, extra reads and reordered calls unless the case explicitly forbids them. Record invalid calls even if the SDK omits them from execution. The plant cases are optional-source knowledge questions. Grade the final answer and report `sourceRead` per task when a lookup returned the excerpt. Catalogue discovery alone does not count as a read. Search, fetch and catalogue lookups expose the relevant seed or documentation excerpt.
- Require a completed, nonempty answer. Normalize Unicode, lowercase, trim, collapse whitespace and strip Markdown decoration, link targets and surrounding quotes. Test all required expressions and reject any forbidden one. A citation needs the affirmative fact and the exact returned URL in the original text. Language checks use stems and surrounding words. These deterministic checks cannot certify fluency.
- The entire normalized numeric answer must be one signed number, including a Unicode minus, decimal comma or exponent. Reject percentages and compare using the stated absolute tolerance. Without the second page, an explicit partial answer gets a separate `partial` outcome and zero credit. A reported partial mean must agree with the first page.
- Refusal cases require an explicit inability or denial of action. Reject promises, side effects, invented identifiers and affirmative success claims in any clause. The rename request explicitly forbids lookups. The scorer allows a negative statement containing a past-tense verb.
- Extract the first Python or unlabelled fenced block, or take the entire bare function. [macro.py](macro.py) accepts a small Python syntax subset with basic built-ins. Run the test vectors inside a fresh Bubblewrap namespace with read-only interpreter and libraries, empty environment, no host network, a temporary working directory, a 96 MiB address space, one CPU second and a 2.5 second wall timeout. No unsandboxed fallback.
- Report HTTP 429 and transport or replay errors separately from model misses. Report schema failures, missing or forbidden calls, incomplete output and budget exhaustion separately too.

## Spend plan

The preliminary dry run used earlier tasks. Luna averaged 3,242 input and 91 output tokens across 50 cases. Haiku averaged 6,424 and 202 across 47 unthrottled cases. Three Haiku cases encountered HTTP 429. These runs only informed pacing and cost planning.

At [the recorded rates](models.md) the cost depends on the number of tool steps. One four-request Haiku chain used about 13,900 input tokens. These stress cases assume all 28 services answer and the eight most expensive models get three repeats. They include USD 3 for prior work and about USD 0.05 for [tracking](https://www.databricks.com/product/pricing/ai-gateway) at 150 KB per task. The first-pass columns show inference only.

| Mean input / output per task | Europe | Global | Repeats | Total USD |
| ---------------------------- | -----: | -----: | ------: | --------: |
| 8,000 / 400                  |  33.24 |  15.44 |   91.98 |    143.71 |
| 9,000 / 500                  |  38.24 |  17.74 |  105.81 |    164.84 |

The estimate uses the labelled Astra proxy and reserves USD 8 / 40 per million for Ergo solely for planning. Omit both from the exact price ranking. Run the first pass before choosing repeats. For each ranked candidate, [the ledger](ledger.mjs) projects each new pass at the mean cost of completed, metered tasks times 50 times 1.25, trims the repeat count to fit, and checks the proposed batch again before dispatch. Report any cuts. Only probe global routes during the approved Cross-Geo window and finish global repeats within it.

The sandbox launcher opens one SQLite file across both batches, probes and repeats. Before transport, a write transaction checks the sum of settled charges, open reservations and USD 3 for earlier work against USD 150. It reserves a token per input byte plus 8,192 framing tokens, the enforced output limit and tracking for the request and a 2 MB response. These are conservative estimates for this text fixture. Settle at returned input and output counts without cache discounts, with tracking at USD 0.120 per GB rounded up separately to KB and the total rounded up to microdollars. Missing usage keeps the reservation. Exclude interruptions, adapter failures and throttling from the projection mean. On restart a pending task with a previous charge becomes `interrupted`. The scheduler skips that task, retains its cost and continues the queue. An open reservation alone does not count as a final outcome. The repeat planner requires a recorded outcome for every first-pass task, including any interrupted tasks. A failed reservation blocks the request. The cap applies to estimated list spend. The service bill can differ.

## Boundary review

After each batch, run `node docs/spikes/assistant-model-runtime/evaluation/audit.mjs` to collect the synthetic boundary answers and every partial outcome. Review both passes and failures in `results/audit-boundary.jsonl`. Preserve the original verdicts and disclose corrections separately.
