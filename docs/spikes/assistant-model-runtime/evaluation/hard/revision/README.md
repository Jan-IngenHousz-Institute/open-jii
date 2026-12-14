# Second calibration

We stopped this run early. The [fixture and memory limits](../../README.md#tool-contracts-and-earlier-runs) affected the results, so we excluded this run from model comparisons.

The IDs in [this set](tasks.mjs) refer to this revision. Compare models on the same revision. The first calibration remains [available separately](../results/calibration.md). All records are synthetic.

The two models differed on six earlier tasks. We kept work-06, session-07 and all five analyses, including the shared outlier success. Four anchors also stay unchanged. These are investigate-04, work-01 and sessions 04 and 05. The other 19 cases include 15 replacements and four extended sessions. Several cases vary the same rule, so report the paired outcomes as well as the headline.

| Cases                     | What changes                                                                                                                    | Reference route                 |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Investigations 01, 07, 10 | The order of run selection and QC changes across three networks. Local exclusions, release windows and signed bias also matter. | 21 calls each                   |
| Investigations 03, 06     | Later pages contain readings that can reverse the result. A revised tag can re-admit a held reading.                            | 22 calls, fewer with filters    |
| Investigations 02, 09     | Join a reading to the protocol then in force and a valid device. The offset can apply before or after gain.                     | 10 calls                        |
| Investigations 05, 08     | Resolve the release register before retrieving three sparse sets of measurements.                                               | 6 of 8 calls                    |
| Work 02 to 05             | Handle independent validity rules, counter rollover, overlapping windows and superseded observations.                           | Python test cases in Bubblewrap |
| Work 07 and 08            | Write a nested protocol, then implement the matching decoder. Both turns must pass.                                             | Two turns                       |
| Sessions 01, 02, 03, 06   | A global exclusion on turn five invalidates earlier weighted totals. An exception survives for one site.                        | Eight turns each                |

The [row tool](../../../../../../packages/mcp/src/tool-registry.ts#L193-L197) advertises filters and a 100-row page limit. Three complete 600-row logs would take 18 reads. The sparse tasks name the tables and the join field. The model may split a filtered selection across calls. The long investigations allow 25 calls, the historical joins 16, and other turns 10 unless the prompt sets an eight-call limit. One final text request follows the last allowed tool step. The [evidence checks](../evidence.mjs) inspect returned row indices and fields across all successful calls through that checkpoint. The reference route only drives tests. Models can use a different order or filter.

Work-02 supplies the PhiPSII and qP equations from the [published methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC12196630/). The prompt defines how to handle invalid readings. Protocol tasks follow the [MultispeQ guide](../../../../../../apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L63-L73) and use the repository validator.

From the hard directory run `node check.mjs`, `node verify.mjs`, `node e2e.mjs` and `node e2e.mjs --revised`. The two revisions share the hard ledger. Calibration stages cal, cal2 and cal3 have distinct request tags and reservation keys. Only cal2 and cal3 allow Sol alongside Luna and Terra. Neither contributes to first-pass ranking. The [refusal audit](../results/audit-refusals.jsonl) records each run separately.
