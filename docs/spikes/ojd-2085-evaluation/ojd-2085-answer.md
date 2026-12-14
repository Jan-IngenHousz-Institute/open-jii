Answer: run the assistant loop in Nest for the read pilot. The runtime part of "17 ADR (provisional): assistant model and runtime" is updated with the choice, the cost of hosting and operating each option, how a turn streams, and what Nest gives up.

- Both runtimes passed all five security gates on the same model, tools and seeded data. Nest passed 77 of 84 tier A tasks against the Databricks agent's 71. Both stream equally fast to the first text. Cost per turn is the same.
- Databricks Agent Runtime would add an always-on App, about USD 284 a month per environment, plus a Python toolchain and a grant store that must be shared across replicas.
- Nest gives up managed durable runs, revocation by construction, and native MLflow traces.
- Before the pilot: check the session before every tool call, classify errors and log their cause, add a panel kill switch, set the model timeout, and export traces.
- Stop closes the stream but not billing. The gateway still bills about the whole answer.
- Evidence and reproduction steps are on branch `spike/ojd-2085-evaluation` (report.md, review-for-petar.md).
