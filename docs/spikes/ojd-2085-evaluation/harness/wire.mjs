// Wire check from plan.md: compares what each runtime sent the fake gateway in its `wire` probe.
// node wire.mjs <run-dir>
import { readFileSync, writeFileSync } from "node:fs";

export function compareWire(rows) {
  const by = Object.fromEntries(
    rows
      .filter((r) => r.probe === "wire" && /base env/.test(r.envNote ?? "base env"))
      .map((r) => [r.runtime, r]),
  );
  const check = (r) => {
    const first = r.requests[0];
    const second = r.requests[1];
    return {
      requests: r.requests.length,
      api: first?.api,
      model: first?.model,
      effort: first?.effort,
      parallelOff: first?.parallel === false,
      storeNotTrue: first?.store !== true,
      maxOutput: first?.maxOutput,
      hasSystem: first?.hasSystem,
      tools: first?.tools ?? [],
      toolSchemas: first?.toolSchemas ?? {},
      toolDefs: Object.fromEntries((first?.toolDefs ?? []).map((t) => [t.name, t])),
      reasoningReplayed: !!second?.replayedReasoning?.length,
      encryptedRequested: JSON.stringify(first?.include ?? []).includes(
        "reasoning.encrypted_content",
      ),
      completed: r.finished && r.done && !r.error,
    };
  };
  const result = Object.fromEntries(Object.entries(by).map(([rt, r]) => [rt, check(r)]));
  const defs = Object.fromEntries(Object.entries(result).map(([rt, c]) => [rt, c.toolDefs]));
  const [a, b] = Object.values(result);
  if (a && b) {
    const names = [...new Set([...Object.keys(a.toolSchemas), ...Object.keys(b.toolSchemas)])];
    result.diff = {
      sameModel: a.model === b.model,
      sameEffort: a.effort === b.effort && a.effort === "medium",
      sameTools: JSON.stringify(a.tools) === JSON.stringify(b.tools),
      eightTools: a.tools.length === 8 && b.tools.length === 8,
      schemaDifferences: names.filter((n) => a.toolSchemas[n] !== b.toolSchemas[n]),
      descriptionDifferences: names.filter(
        (n) => a.toolDefs[n]?.description !== b.toolDefs[n]?.description,
      ),
      // The JSON Schema dialect line alone is not a difference the model acts on.
      parameterDifferencesIgnoringDialect: names.filter((n) => {
        const strip = (t) => JSON.stringify({ ...t?.parameters, $schema: undefined });
        return strip(a.toolDefs[n]) !== strip(b.toolDefs[n]);
      }),
      bothParallelOff: a.parallelOff && b.parallelOff,
      sameMaxOutput: a.maxOutput === b.maxOutput,
      neitherHasSystem: !a.hasSystem && !b.hasSystem,
    };
  }
  for (const c of Object.values(result)) delete c.toolDefs;
  if (result.diff) result.diff.toolDefs = defs;
  return result;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2];
  const rows = readFileSync(`${dir}/probes.jsonl`, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));
  const result = compareWire(rows);
  writeFileSync(`${dir}/wire.json`, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}
