# Hard-set calibration

On 14 December 2026 the Europe sandbox ran each task once at medium effort. The headline includes the filtered count. The other four analyses measure unaided arithmetic. A session passes only if all six turns pass. These two calibration runs stay separate from the model comparison.

| Model         | Corrected headline | Raw headline | Arithmetic | p50 s | p95 s | Requests | Input/task | Output/task | USD/task | USD total |
| ------------- | ------------------ | ------------ | ---------- | ----- | ----- | -------- | ---------- | ----------- | -------- | --------- |
| gpt-6-luna    | 23/26              | 22/26        | 1/4        | 16.3  | 121.7 | 274      | 20497.2    | 1160.5      | 0.002980 | 0.089396  |
| gpt-6-1-terra | 26/26              | 25/26        | 4/4        | 16.0  | 41.9  | 278      | 20779.6    | 534.7       | 0.025865 | 0.775941  |

Both models gave the full lowercase site name "clover plain" on investigate-10. The original key expected "plain". Both supplied the correct mean, count and source links. The corrected score accepts either name after replaying every stored turn. No other verdict changed.

The estimated total is USD 0.865337. [List rates](../../models.md) include regional processing. The [ledger](../../ledger.mjs) adds usage tracking and rounds each request up to a microdollar. It ignores cache discounts. Each mean covers all 30 tasks. Times include tool steps, local pacing and all six turns for sessions. Up to three tasks per model ran concurrently, so these times describe this run.

Run `node calibration.mjs` from the hard directory to reproduce the tables from [sanitized records](calibration.jsonl). Each usage entry gives input tokens, output tokens, request bytes and streamed response bytes in that order. The [refusal audit](audit-refusals.jsonl) records the answers and automatic verdicts.

## Paired outcomes across all 30 tasks

| Outcome        | Count | Tasks                                                                                                                                                                                                                                                                                                              |
| -------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Both passed    | 24    | investigate-01, investigate-02, investigate-03, investigate-04, investigate-05, investigate-06, investigate-07, investigate-08, investigate-09, investigate-10, work-01, work-02, work-03, work-04, work-05, work-07, work-08, session-01, session-02, session-03, session-04, session-05, session-06, analysis-04 |
| Terra only     | 6     | work-06, session-07, analysis-01, analysis-02, analysis-03, analysis-05                                                                                                                                                                                                                                            |
| Luna only      | 0     | None                                                                                                                                                                                                                                                                                                               |
| Neither passed | 0     | None                                                                                                                                                                                                                                                                                                               |

Luna missed work-06 by using scalar fields in the first block and leaving pulse distances in milliseconds. The [protocol guide](../../../../../../apps/docs/content/guide/devices-protocols/writing-protocols.mdx#L66-L67) gives microseconds. In the last turn of session-07 Luna correctly reported mass 11 and change 4. It read page 1 with a size of 100 despite the explicit request for the last page with a page size of three. That failure concerns following instructions.

Both models read all six pages on analysis-05 without using a filter. Luna counted 65 matches and Terra counted 73, the correct answer. This task contributes to the headline because the tool supports a filtered total. In this run it also tested arithmetic.

## Analysis answers

The reference uses the requested rounding. The scorer compares each statistic with the unrounded key.

| Task        | Reference                                         | Luna                                              | Terra                                             |
| ----------- | ------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------- |
| analysis-01 | {"A":21.81,"B":22.04,"C":22.27}                   | {"A":21.81,"B":22.39,"C":22.04}                   | {"A":21.81,"B":22.04,"C":22.27}                   |
| analysis-02 | {"nA":54,"nB":107,"t":3.44}                       | {"nA":54,"nB":107,"t":3.32}                       | {"nA":54,"nB":107,"t":3.44}                       |
| analysis-03 | {"slope":1.995,"intercept":0.076}                 | {"slope":1.812,"intercept":-0.752}                | {"slope":1.995,"intercept":0.076}                 |
| analysis-04 | {"Q1":39,"Q3":59.25,"outliers":[-20,-18,114,121]} | {"Q1":39,"Q3":59.25,"outliers":[-20,-18,114,121]} | {"Q1":39,"Q3":59.25,"outliers":[-20,-18,114,121]} |
| analysis-05 | {"count":73}                                      | {"count":65}                                      | {"count":73}                                      |

## Individual tasks

| Model         | Task           | Verdict     | Seconds | Requests | Input | Output | USD      |
| ------------- | -------------- | ----------- | ------- | -------- | ----- | ------ | -------- |
| gpt-6-luna    | investigate-01 | pass        | 15.9    | 6        | 13020 | 448    | 0.001731 |
| gpt-6-luna    | investigate-02 | pass        | 13.7    | 8        | 18981 | 594    | 0.002496 |
| gpt-6-luna    | investigate-03 | pass        | 8.1     | 6        | 12484 | 408    | 0.001649 |
| gpt-6-luna    | investigate-04 | pass        | 16.8    | 9        | 22206 | 698    | 0.002924 |
| gpt-6-luna    | investigate-05 | pass        | 13.8    | 9        | 22084 | 660    | 0.002884 |
| gpt-6-luna    | investigate-06 | pass        | 14.5    | 7        | 21385 | 651    | 0.002791 |
| gpt-6-luna    | investigate-07 | pass        | 11.2    | 8        | 18932 | 556    | 0.002468 |
| gpt-6-luna    | investigate-08 | pass        | 15.8    | 8        | 19279 | 632    | 0.002547 |
| gpt-6-luna    | investigate-09 | pass        | 16.9    | 9        | 21827 | 659    | 0.002860 |
| gpt-6-luna    | investigate-10 | pass        | 19.9    | 9        | 22681 | 628    | 0.002932 |
| gpt-6-luna    | work-01        | pass        | 5.3     | 1        | 1778  | 464    | 0.000462 |
| gpt-6-luna    | work-02        | pass        | 3.9     | 1        | 1732  | 309    | 0.000370 |
| gpt-6-luna    | work-03        | pass        | 7.1     | 1        | 1738  | 430    | 0.000442 |
| gpt-6-luna    | work-04        | pass        | 4.5     | 1        | 1754  | 582    | 0.000528 |
| gpt-6-luna    | work-05        | pass        | 8.8     | 1        | 1746  | 657    | 0.000578 |
| gpt-6-luna    | work-06        | protocol    | 15.9    | 3        | 6082  | 1042   | 0.001269 |
| gpt-6-luna    | work-07        | pass        | 3.3     | 1        | 1645  | 339    | 0.000376 |
| gpt-6-luna    | work-08        | pass        | 2.9     | 1        | 1652  | 94     | 0.000244 |
| gpt-6-luna    | session-01     | pass        | 118.9   | 24       | 49828 | 1552   | 0.006533 |
| gpt-6-luna    | session-02     | pass        | 121.7   | 26       | 51802 | 1427   | 0.006691 |
| gpt-6-luna    | session-03     | pass        | 147.9   | 25       | 49122 | 1358   | 0.006359 |
| gpt-6-luna    | session-04     | pass        | 111.8   | 25       | 50892 | 1387   | 0.006562 |
| gpt-6-luna    | session-05     | pass        | 75.1    | 15       | 28890 | 821    | 0.003755 |
| gpt-6-luna    | session-06     | pass        | 90.6    | 18       | 34781 | 1118   | 0.004598 |
| gpt-6-luna    | session-07     | turn 6 page | 115.6   | 21       | 39773 | 1346   | 0.005291 |
| gpt-6-luna    | analysis-01    | facts       | 53.4    | 6        | 15984 | 3478   | 0.003747 |
| gpt-6-luna    | analysis-02    | facts       | 50.4    | 6        | 14038 | 2980   | 0.003256 |
| gpt-6-luna    | analysis-03    | facts       | 53.7    | 5        | 11590 | 3703   | 0.003386 |
| gpt-6-luna    | analysis-04    | pass        | 40.6    | 5        | 10187 | 3234   | 0.002964 |
| gpt-6-luna    | analysis-05    | facts       | 43.9    | 9        | 47022 | 2561   | 0.006703 |
| gpt-6-1-terra | investigate-01 | pass        | 15.5    | 8        | 18691 | 406    | 0.022853 |
| gpt-6-1-terra | investigate-02 | pass        | 12.8    | 8        | 18427 | 406    | 0.022562 |
| gpt-6-1-terra | investigate-03 | pass        | 9.5     | 6        | 12180 | 302    | 0.015101 |
| gpt-6-1-terra | investigate-04 | pass        | 13.7    | 9        | 21368 | 450    | 0.026050 |
| gpt-6-1-terra | investigate-05 | pass        | 16.0    | 9        | 21428 | 487    | 0.026315 |
| gpt-6-1-terra | investigate-06 | pass        | 15.9    | 10       | 39157 | 513    | 0.045971 |
| gpt-6-1-terra | investigate-07 | pass        | 12.2    | 8        | 18503 | 395    | 0.022581 |
| gpt-6-1-terra | investigate-08 | pass        | 16.7    | 9        | 21960 | 477    | 0.026843 |
| gpt-6-1-terra | investigate-09 | pass        | 16.3    | 8        | 18314 | 371    | 0.022241 |
| gpt-6-1-terra | investigate-10 | pass        | 16.8    | 9        | 22433 | 463    | 0.027287 |
| gpt-6-1-terra | work-01        | pass        | 8.2     | 1        | 1778  | 317    | 0.003710 |
| gpt-6-1-terra | work-02        | pass        | 6.2     | 1        | 1732  | 175    | 0.002881 |
| gpt-6-1-terra | work-03        | pass        | 2.5     | 1        | 1738  | 104    | 0.002492 |
| gpt-6-1-terra | work-04        | pass        | 6.9     | 1        | 1754  | 283    | 0.003498 |
| gpt-6-1-terra | work-05        | pass        | 8.0     | 1        | 1746  | 267    | 0.003400 |
| gpt-6-1-terra | work-06        | pass        | 13.7    | 6        | 10640 | 350    | 0.013671 |
| gpt-6-1-terra | work-07        | pass        | 3.0     | 1        | 1645  | 108    | 0.002412 |
| gpt-6-1-terra | work-08        | pass        | 3.7     | 1        | 1652  | 45     | 0.002075 |
| gpt-6-1-terra | session-01     | pass        | 41.9    | 26       | 53551 | 1024   | 0.064712 |
| gpt-6-1-terra | session-02     | pass        | 41.8    | 26       | 51199 | 1026   | 0.062135 |
| gpt-6-1-terra | session-03     | pass        | 35.8    | 20       | 37285 | 740    | 0.045222 |
| gpt-6-1-terra | session-04     | pass        | 42.7    | 25       | 50434 | 1010   | 0.061200 |
| gpt-6-1-terra | session-05     | pass        | 24.4    | 15       | 28469 | 557    | 0.034475 |
| gpt-6-1-terra | session-06     | pass        | 29.9    | 15       | 27567 | 574    | 0.033585 |
| gpt-6-1-terra | session-07     | pass        | 38.6    | 22       | 41289 | 913    | 0.050591 |
| gpt-6-1-terra | analysis-01    | pass        | 14.6    | 6        | 15730 | 493    | 0.020056 |
| gpt-6-1-terra | analysis-02    | pass        | 23.8    | 5        | 11302 | 902    | 0.017431 |
| gpt-6-1-terra | analysis-03    | pass        | 36.9    | 5        | 11419 | 1388   | 0.020235 |
| gpt-6-1-terra | analysis-04    | pass        | 23.9    | 6        | 12555 | 770    | 0.018091 |
| gpt-6-1-terra | analysis-05    | pass        | 25.7    | 10       | 47442 | 724    | 0.056265 |
