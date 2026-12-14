# Frankfurt model inventory

On 14 December 2026, `databricks registered-models list --catalog-name system --schema-name ai --profile sandbox` returned 124 registrations. The table keeps general chat releases from July 1 onward. The links on dates point to release evidence. We checked dates independently of registry timestamps. Distinct tiers such as Carbon and Neon serve different workloads. We dropped superseded versions within a tier.

Only **Europe** rows are eligible for calls. The [regional list](https://docs.databricks.com/aws/en/unity-gateway/model-region-availability), [model descriptions](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models) and [tool support](https://docs.databricks.com/aws/en/machine-learning/model-serving/function-calling) must agree. Global routing or a missing Frankfurt route blocks a run. A registry entry can survive retirement.

Sandbox `system.billing.list_prices` supplies USD per DBU by SKU, never token counts per model. The [proprietary](https://www.databricks.com/product/pricing/proprietary-foundation-model-serving) and [open model](https://www.databricks.com/product/pricing/foundation-model-serving) rates give uncached input / output DBU per million short-context tokens. USD estimates use the [effective list price](https://docs.databricks.com/aws/en/admin/system-tables/pricing) and the published 10% regional uplift for marked models. Blocked rows show hypothetical rates only. See `models.json` for SKU assignments, dates, source links and exceptions.

| Registry name                         | Release (2026)                                                                                | Route                         | DBU/M                     | USD/M              |
| ------------------------------------- | --------------------------------------------------------------------------------------------- | ----------------------------- | ------------------------- | ------------------ |
| `databricks-gpt-6-2-sol`              | [11-17](https://openai.com/research/index/release/)                                           | Europe                        | 28.571 / 142.857          | 2.2 / 11.0         |
| `databricks-gpt-6-1-terra`            | [10-26](https://help.openai.com/en/articles/9624314-model-release-notes)                      | Europe                        | 14.286 / 71.429           | 1.1 / 5.5          |
| `databricks-gpt-6-luna`               | [09-22](https://openai.com/research/index/release/)                                           | Europe                        | 1.429 / 7.143             | 0.11 / 0.55        |
| `databricks-gpt-6-3-astra`            | [12-11](https://openai.com/index/introducing-gpt-6-3-astra/)                                  | Europe                        | 114.286 / 571.429 (proxy) | 8.8 / 44.0 (proxy) |
| `databricks-claude-haiku-5-5`         | [10-07](https://www.anthropic.com/claude-haiku-5-5)                                           | Europe                        | 1.429 / 7.143             | 0.11 / 0.55        |
| `databricks-claude-sonnet-5-5`        | [09-28](https://www.anthropic.com/claude-sonnet-5-5)                                          | Europe                        | 28.571 / 142.857          | 2.2 / 11.0         |
| `databricks-claude-opus-5-5`          | [09-22](https://www.anthropic.com/claude-opus-5-5)                                            | Europe                        | 57.143 / 285.714          | 4.4 / 22.0         |
| `databricks-claude-fable-5-2`         | [11-09](https://www.anthropic.com/claude-fable-and-mythos-5-2)                                | Not run: Cross-Geo            | 114.286 / 571.429         | 8.8 / 44.0         |
| `databricks-gemini-4-neon`            | [11-18](https://docs.cloud.google.com/gemini/platform/models/model-versions)                  | Europe                        | 53.571 / 267.857          | 4.125 / 20.625     |
| `databricks-gemini-4-carbon`          | [11-10](https://docs.cloud.google.com/gemini/platform/models/model-versions)                  | Europe                        | 71.429 / 357.143          | 5.5 / 27.5         |
| `databricks-gemini-4-hydrogen`        | [11-12](https://docs.cloud.google.com/gemini/platform/models/model-versions)                  | Not run: Cross-Geo            | 26.786 / 133.929          | 2.063 / 10.313     |
| `databricks-gemini-4-argon`           | [10-13](https://docs.cloud.google.com/gemini/platform/models/model-versions)                  | Not run: Cross-Geo            | 71.429 / 357.143          | 5.5 / 27.5         |
| `databricks-gemini-3-8-flash`         | [09-02](https://docs.cloud.google.com/gemini/platform/models/model-versions)                  | Not run: Cross-Geo            | 10.714 / 53.571           | 0.825 / 4.125      |
| `databricks-gemini-3-5-flash-lite`    | [07-21](https://docs.cloud.google.com/gemini/platform/models/model-versions)                  | Not run: Cross-Geo            | 5.357 / 44.643            | 0.412 / 3.438      |
| `databricks-grok-4-7`                 | [09-21](https://x.ai/news/grok-4-7)                                                           | Not run: Cross-Geo            | 35.714 / 107.143          | 2.75 / 8.25        |
| `databricks-glm-5-4`                  | [11-23](https://z.ai/blog/glm-5.4?lang=en)                                                    | Not run: no Frankfurt listing | 20 / 62.857               | 1.68 / 5.28        |
| `databricks-glm-5-3-flash`            | [08-26](https://artificialanalysis.ai/models/glm-5-3-flash)                                   | Not run: Cross-Geo            | 2.143 / 7.143             | 0.18 / 0.6         |
| `databricks-kimi-k3`                  | [07-16](https://www.kimi.com/code/docs/en/kimi-code/whats-new.html)                           | Not run: Cross-Geo            | 42.857 / 214.286          | 3.3 / 16.5         |
| `databricks-deepseek-v4-1-flash-1017` | [10-17](https://artificialanalysis.ai/models/deepseek-v4-1-flash-1017)                        | Not run: Cross-Geo            | 4.286 / 17.143            | 0.36 / 1.44        |
| `databricks-amazon-ergo-1-0`          | [12-01](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-amazon-ergo-1-0.html) | Not run: Cross-Geo            | Launch waiver             | Unpublished        |

Astra 6.3 uses the Astra 6.2 rate as a proxy because [OpenAI reports price parity](https://openai.com/index/introducing-gpt-6-3-astra/). The Databricks token table has no 6.3 row. Gemini 3.8 Flash has no arrow in the region list, but its model description requires global routing. Gemini 4 Hydrogen also requires global routing and lacks explicit tool confirmation in the gateway function list. GLM 5.4 was announced on November 23 and arrived on Databricks on December 2.

## Exclusions

Dates refer to 2026 where shown. The [July](https://docs.databricks.com/aws/en/release-notes/product/2026/july), [August](https://docs.databricks.com/aws/en/release-notes/product/2026/august), [September](https://docs.databricks.com/aws/en/release-notes/product/2026/september), [October](https://docs.databricks.com/aws/en/release-notes/product/2026/october), [November](https://docs.databricks.com/aws/en/release-notes/product/2026/november) and [December](https://docs.databricks.com/aws/en/release-notes/product/2026/december) Databricks release notes provide platform availability and retirement dates.

| Registry name                              | Reason                                                                                                                     |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `bge_base_en_v1_5`                         | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `bge_large_en_v1_5`                        | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `bge_m3`                                   | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `bge_small_en_v1_5`                        | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `chronos-t5-large`                         | [Time series forecasting.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)     |
| `databricks-claude-3-7-sonnet`             | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-fable-5`                | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-fable-5-1`              | [09-01 Fable 5.2 is cheaper.](https://artificialanalysis.ai/models/claude-fable-5-1)                                       |
| `databricks-claude-fable-5-1-pre-efs-zdr`  | [Duplicate retention variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models) |
| `databricks-claude-fable-5-2-pre-efs-zdr`  | [Duplicate retention variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models) |
| `databricks-claude-haiku-4-5`              | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-opus-4-1`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-opus-4-5`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-opus-4-6`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-opus-4-7`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-opus-4-8`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-opus-5`                 | [07-24 Opus 5.5 is cheaper.](https://artificialanalysis.ai/models/claude-opus-5)                                           |
| `databricks-claude-sonnet-4`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-sonnet-4-5`             | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-sonnet-4-6`             | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-claude-sonnet-5`               | [Predates July 2026.](https://platform.claude.com/docs/en/about-claude/model-deprecations)                                 |
| `databricks-deepseek-v4-1-flash`           | [09-10 The October 17 revision replaces it.](https://artificialanalysis.ai/models/deepseek-v4-1-flash)                     |
| `databricks-deepseek-v4-1-flash-1017-fast` | [Throughput variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)          |
| `databricks-deepseek-v4-1-flash-scale`     | [Throughput variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)          |
| `databricks-deepseek-v4-flash-0731`        | [07-31 Retired on November 5.](https://docs.databricks.com/aws/en/release-notes/product/2026/november)                     |
| `databricks-deepseek-v4-pro-0813`          | [Pro variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-gemini-2-5-flash`              | [Predates July 2026.](https://docs.cloud.google.com/gemini/platform/models/model-versions)                                 |
| `databricks-gemini-2-5-pro`                | [Pro variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-gemini-3-1-flash-image`        | [Image generation.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)            |
| `databricks-gemini-3-1-flash-lite`         | [Predates July 2026.](https://docs.cloud.google.com/gemini/platform/models/model-versions)                                 |
| `databricks-gemini-3-1-pro`                | [Pro variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-gemini-3-5-flash`              | [Predates July 2026.](https://docs.cloud.google.com/gemini/platform/models/model-versions)                                 |
| `databricks-gemini-3-6-flash`              | [07-21 Retired on November 19.](https://docs.databricks.com/aws/en/release-notes/product/2026/november)                    |
| `databricks-gemini-3-7-flash`              | [08-13 3.8 Flash has the same rates.](https://artificialanalysis.ai/models/gemini-3-7-flash)                               |
| `databricks-gemini-3-flash`                | [Predates July 2026.](https://docs.cloud.google.com/gemini/platform/models/model-versions)                                 |
| `databricks-gemini-3-pro`                  | [Pro variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-gemini-3-pro-image`            | [Image generation.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)            |
| `databricks-gemini-nano-banana-2-1`        | [Image generation.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)            |
| `databricks-glm-5-2`                       | [06-16 Released June 16, before the July Databricks launch.](https://artificialanalysis.ai/models/glm-5-2)                 |
| `databricks-glm-5-3`                       | [08-18 5.4 has the same rates. 5.3 also needs Cross-Geo.](https://artificialanalysis.ai/models/glm-5-3)                    |
| `databricks-glm-5-3-fast`                  | [Throughput variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)          |
| `databricks-glm-5-3-flash-scale`           | [Throughput variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)          |
| `databricks-glm-5-5`                       | [Registry entry only. No verified launch, Frankfurt route or rate.](https://docs.z.ai/guides/llm/glm-5.5)                  |
| `databricks-gpt-5`                         | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-1`                       | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-1-codex-max`             | [Code specialist.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `databricks-gpt-5-1-codex-mini`            | [Code specialist.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `databricks-gpt-5-2`                       | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-2-codex`                 | [Code specialist.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `databricks-gpt-5-3-codex`                 | [Code specialist.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `databricks-gpt-5-4`                       | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-4-mini`                  | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-4-nano`                  | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-5`                       | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-5-pro`                   | [Pro variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-gpt-5-6-luna`                  | [07-09 The newer GPT-6 tier costs less.](https://artificialanalysis.ai/models/gpt-5-6-luna)                                |
| `databricks-gpt-5-6-sol`                   | [07-09 The newer GPT-6 tier costs less.](https://artificialanalysis.ai/models/gpt-5-6-sol)                                 |
| `databricks-gpt-5-6-terra`                 | [07-09 The newer GPT-6 tier costs less.](https://artificialanalysis.ai/models/gpt-5-6-terra)                               |
| `databricks-gpt-5-mini`                    | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-5-nano`                    | [Predates July 2026.](https://developers.openai.com/api/docs/changelog/)                                                   |
| `databricks-gpt-6-1-sol`                   | [09-29 6.2 Sol has the same uncached rate.](https://artificialanalysis.ai/models/gpt-6-1-sol)                              |
| `databricks-gpt-6-2-astra`                 | [11-17 6.3 Astra costs the same or less at OpenAI list rates.](https://artificialanalysis.ai/models/gpt-6-2-astra)         |
| `databricks-gpt-6-astra`                   | [09-03 6.3 Astra costs the same or less at OpenAI list rates.](https://artificialanalysis.ai/models/gpt-6-astra)           |
| `databricks-gpt-6-sol`                     | [09-22 6.2 Sol has the same uncached rate.](https://artificialanalysis.ai/models/gpt-6-sol)                                |
| `databricks-grok-4-6`                      | [08-12 4.7 has the same rates.](https://artificialanalysis.ai/models/grok-4-6)                                             |
| `databricks-inkling`                       | [07-15 Retired on October 30.](https://docs.databricks.com/aws/en/release-notes/product/2026/october)                      |
| `databricks-kimi-k2-7-code`                | [Code specialist.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `databricks-kimi-k3-1-pro`                 | [Pro variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-kimi-k3-1-pro-fast`            | [Throughput variant.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)          |
| `databricks-openjev-qwen35-4b`             | [Judge model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `databricks-qwen35-122b-a10b`              | [Predates July 2026.](https://artificialanalysis.ai/models/qwen3-5-122b-a10b)                                              |
| `dbrx_base`                                | [Predates July 2026.](https://huggingface.co/databricks/dbrx-instruct)                                                     |
| `dbrx_instruct`                            | [Predates July 2026.](https://huggingface.co/databricks/dbrx-instruct)                                                     |
| `gemma-3-12b-it`                           | [Predates July 2026.](https://huggingface.co/google/gemma-3-12b-it)                                                        |
| `gpt-oss-120b`                             | [Predates July 2026.](https://openai.com/index/introducing-gpt-oss/)                                                       |
| `gpt-oss-20b`                              | [Predates July 2026.](https://openai.com/index/introducing-gpt-oss/)                                                       |
| `gte_base_en_v1_5`                         | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `gte_large_en_v1_5`                        | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `llama-4-maverick`                         | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `llama_v3_2_1b`                            | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `llama_v3_2_1b_instruct`                   | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `llama_v3_2_3b`                            | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `llama_v3_2_3b_instruct`                   | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `llama_v3_3_70b_instruct`                  | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `llama_v3_flash_preview`                   | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_3_70b`                         | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_3_70b_instruct`                | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_3_8b`                          | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_3_8b_instruct`                 | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_v3_1_405b`                     | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_v3_1_405b_instruct_fp8`        | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_v3_1_70b`                      | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_v3_1_70b_instruct`             | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_v3_1_8b`                       | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `meta_llama_v3_1_8b_instruct`              | [Predates July 2026.](https://www.llama.com/models/)                                                                       |
| `mistral_7b_instruct_v0_1`                 | [Predates July 2026.](https://docs.mistral.ai/getting-started/models)                                                      |
| `mistral_7b_instruct_v0_2`                 | [Predates July 2026.](https://docs.mistral.ai/getting-started/models)                                                      |
| `mistral_7b_v0_1`                          | [Predates July 2026.](https://docs.mistral.ai/getting-started/models)                                                      |
| `mixtral_8x7b_instruct_v0_1`               | [Predates July 2026.](https://docs.mistral.ai/getting-started/models)                                                      |
| `mixtral_8x7b_v0_1`                        | [Predates July 2026.](https://docs.mistral.ai/getting-started/models)                                                      |
| `qwen3-embedding-0-6b`                     | [Embedding model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)             |
| `qwen3-next-80b-a3b-instruct`              | [Predates July 2026.](https://huggingface.co/Qwen/Qwen3-Next-80B-A3B-Instruct)                                             |
| `typesafeai-jev-1-14-0`                    | [Judge model.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)                 |
| `whisper_large_v3`                         | [Speech recognition.](https://docs.databricks.com/aws/en/machine-learning/foundation-model-apis/supported-models)          |
