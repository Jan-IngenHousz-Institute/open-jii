Answer: run the assistant loop in Nest, with changes from launch. The runtime part of "17 ADR (provisional): assistant model and runtime" is updated with the choice, the cost of hosting and operating each option, how a turn streams, and what Nest gives up.

- On the same model, tools and seeded data, both runtimes passed all five security gates on reads. Nest passed 77 of 84 tier A tasks, Databricks Agent Runtime 71. Time to first text and cost per turn were equal.
- With changes, Databricks' grant would carry `openjii:write` out of openJII. Databricks would also add an always-on App, about USD 284 a month per environment, and a Python toolchain. Scores with changes: Nest 92.5, Databricks 73.1.
- Launch conditions: check the session and write permission before every tool call, follow "18 Design rules" for changes, classify errors and log their cause, add a panel kill switch, set the model timeout, export traces, reserve spend before each model attempt, and persist each change's create key.
- No change turn was measured yet. The rerun with change tasks waits on PR 1 and the agent change store branch. Stop closes the stream, but the gateway still bills about the whole answer.
- Evidence is on branch `spike/ojd-2085-evaluation` (report.md, review-for-petar.md).
