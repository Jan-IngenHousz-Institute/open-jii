import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const base = new URL("./results/", import.meta.url);
const { candidates } = JSON.parse(readFileSync(new URL("./models.json", import.meta.url)));
const tasks = JSON.parse(readFileSync(new URL("./tasks.json", import.meta.url)));
const categories = [...new Set(tasks.map((t) => t.category))];
const data = readFileSync(new URL("measurements.jsonl", base), "utf8")
  .trim()
  .split("\n")
  .map((s) => JSON.parse(s));
const sum = (rows, pick) => rows.reduce((s, r) => s + pick(r), 0);
const missing = ["interrupted", "adapter", "throttled"];
const mean = (rows, pick) => sum(rows, pick) / rows.length;
const pct = (rows, p) =>
  rows.map((r) => r.elapsed).sort((a, b) => a - b)[Math.ceil(p * rows.length) - 1];
const ok = (r) => r.reason === "pass";
const metrics = [];
for (const [group, rows] of Object.entries(
  Object.groupBy(
    data.filter((r) => r.run !== "probe"),
    (r) => r.run + "/" + r.model,
  ),
)) {
  const [run, model] = group.split("/");
  const info = candidates["databricks-" + model];
  const eligible = rows.filter((r) => !missing.includes(r.reason));
  const steps = eligible.flatMap((r) => r.steps);
  const requests = eligible.flatMap((r) => r.requests);
  const input = sum(steps, (s) => s[0]),
    output = sum(steps, (s) => s[1]);
  const kB = sum(requests, (r) => Math.ceil(r.input / 1000) + Math.ceil(r.output / 1000));
  const cost = info.usdPerMillion
    ? (input * info.usdPerMillion[0] + output * info.usdPerMillion[1] + kB * 0.12) / 1e6
    : null;
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  assert.ok(rows.every((r) => tasks.some((t) => t.id === r.id)));
  assert.equal(requests.length, steps.length);
  const passed = eligible.filter(ok).length;
  const score = passed / eligible.length;
  const unit = cost === null ? null : cost / eligible.length;
  const failed = eligible.filter((r) => !ok(r)).map((r) => r.id);
  metrics.push({
    run,
    model,
    total: rows.length,
    graded: eligible.length,
    passed,
    score,
    unit,
    rankable: unit !== null && model !== "gpt-6-3-astra" && eligible.length === 50,
    byCategory: Object.fromEntries(
      categories.map((cat) => {
        const cases = eligible.filter((r) => r.id.startsWith(cat + "-"));
        return [cat, [cases.filter(ok).length, cases.length]];
      }),
    ),
    failed,
    excluded: rows.filter((r) => missing.includes(r.reason)).map((r) => [r.id, r.reason]),
    toolErrors: sum(eligible, (r) => r.toolErrors),
    schema: sum(eligible, (r) => r.schema),
    p50: pct(eligible, 0.5),
    p95: pct(eligible, 0.95),
    input,
    output,
    requests: requests.length,
    kB,
    cost,
    sourceReads: eligible.filter((r) => r.sourceRead).map((r) => r.id),
    withoutOversize: eligible.filter((r) => ok(r) && r.id !== "number-06").length,
    withoutBoth: eligible.filter((r) => ok(r) && !["number-06", "plant-03"].includes(r.id)).length,
  });
}
const first = metrics.filter((r) => r.run === "r1");
let pool = first.filter((r) => r.rankable).toSorted((a, b) => a.unit - b.unit || b.score - a.score);
const order = [];
for (let layer = 1; pool.length; layer++) {
  let best = -1;
  const front = pool.filter((x) => {
    if (x.score <= best) return false;
    best = x.score;
    return true;
  });
  for (const r of front) {
    r.layer = layer;
    order.push(r.model);
  }
  pool = pool.filter((x) => !front.includes(x));
}
writeFileSync(new URL("summary.json", base), JSON.stringify({ order, metrics }, null, 2) + "\n");
console.log("First-pass order", order.join(" "));
for (const r of first)
  console.log(r.model, r.passed + "/" + r.graded, r.unit?.toFixed(5), r.layer, r.failed.join(","));
const table = (headers, rows) =>
  [headers, headers.map(() => "---"), ...rows]
    .map((row) => "| " + row.join(" | ") + " |")
    .join("\n");
const format = (value, places = 0) => (Number.isFinite(value) ? value.toFixed(places) : "n/a");
const info = (r) => candidates["databricks-" + r.model];
const label = (r) =>
  r.model + (info(r).promoThrough ? " (promo)" : r.model === "gpt-6-3-astra" ? " (proxy)" : "");
const byScore = first.toSorted((a, b) => b.score - a.score || a.unit - b.unit);
const shownCost = (r) => (r.unit === null ? "unpriced" : format(r.unit, 5));
const tally = (r) => r.passed + "/" + r.graded;
const lines = [
  "# Assistant evaluation results",
  "",
  "These are deterministic scores on synthetic fixtures. A pass here does not establish scientific correctness on a real study. The [inventory](../models.md) lists release evidence, regions, price sources and promotion dates. The [evaluation guide](../README.md) describes the prompts, scoring rules and spend limits.",
  "",
  "## First pass",
  "",
  "Scores use completed cases. The exclusions column counts throttling, transport errors and interruptions. Latencies are nearest-rank percentiles in milliseconds. Token columns show mean input and output per graded task across all steps. The list cost includes tracking, counts all input at the uncached rate and excludes requests without a completed measurement. The ledger keeps their reservations.",
  "",
  table(
    [
      "Model",
      "Pass",
      "Excluded",
      "Input",
      "Output",
      "p50",
      "p95",
      "USD/task",
      "Tool errors",
      "Schema errors",
    ],
    byScore.map((r) => [
      label(r),
      tally(r),
      r.excluded.length,
      format(r.input / r.graded),
      format(r.output / r.graded),
      r.p50,
      r.p95,
      shownCost(r),
      r.toolErrors,
      r.schema,
    ]),
  ),
  "",
  "## Score and cost",
  "",
  "Each point below beats every cheaper service on passes. Only complete 50-case runs with published rates qualify. To choose eight services for repeats, remove these points and apply the same rule again until the set is full. Within a layer, take the cheaper service first. The Astra 6.3 price is a proxy. Ergo has no published token price.",
  "",
  table(
    ["First frontier", "Pass", "USD/task"],
    order
      .filter((model) => first.find((r) => r.model === model).layer === 1)
      .map((model) => {
        const r = first.find((r) => r.model === model);
        return [label(r), tally(r), shownCost(r)];
      }),
  ),
  "",
  "## Categories and sensitivity",
  "",
  "Plant cases measure knowledge with optional sources. Reads count tasks where a lookup returned the excerpt. The last two columns remove the oversized request and then also the RIDES label question. Case number-06 only serves a direct table read, so prior table discovery can fail. The wording of plant-03 allows some readers to interpret the list as three labels instead of a choice between NPQ and NPQt.",
  "",
  table(
    ["Model", ...categories, "Plant reads", "Without number-06", "Without both"],
    byScore.map((r) => [
      label(r),
      ...categories.map((cat) => r.byCategory[cat].join("/")),
      r.sourceReads.length,
      r.graded === 50 ? r.withoutOversize + "/49" : "n/a",
      r.graded === 50 ? r.withoutBoth + "/48" : "n/a",
    ]),
  ),
  "",
  "## Misses",
  "",
  table(
    ["Model", "Failed cases", "Excluded cases"],
    byScore.map((r) => [
      label(r),
      r.failed.join(", ") || "none",
      r.excluded.map((pair) => pair.join(" ")).join(", ") || "none",
    ]),
  ),
  "",
  "## Reproduction",
  "",
  "Run `node docs/spikes/assistant-model-runtime/evaluation/report.mjs` to rebuild the summaries from [per-task measurements](measurements.jsonl). Each row carries the original verdict, tool names, elapsed milliseconds, input and output tokens by step, the wire options and the launcher hash. The file omits prompts, opaque state and answer bodies. [Boundary and partial answers](audit-boundary.jsonl) are available for inspection.",
];
const probes = data.filter((r) => r.run === "probe");
if (probes.length)
  lines.push(
    "",
    "## Cross-Geo reachability",
    "",
    "One probe per service. An unsuccessful route did not enter the timed comparison.",
    "",
    table(
      ["Model", "Result", "HTTP", "API", "Effort"],
      probes.map((r) => [
        r.model,
        r.reason === "probe" ? "reachable" : r.reason,
        r.requests[0]?.status ?? "n/a",
        r.requests[0]?.wire.path.split("/").at(-1) ?? "n/a",
        r.requests[0]?.wire.effort ?? "omitted",
      ]),
    ),
  );
const repeated = order.filter((model) => metrics.some((r) => r.model === model && r.run !== "r1"));
if (repeated.length)
  lines.push(
    "",
    "## Repeated runs",
    "",
    table(
      ["Model", "First", "Second", "Third", "Fourth", "Pass range", "Mean USD/task"],
      repeated.map((model) => {
        const runs = metrics.filter((r) => r.model === model);
        const hits = runs.filter((r) => r.graded === 50).map((r) => r.passed);
        return [
          label(runs[0]),
          ...["r1", "r2", "r3", "r4"].map((id) => {
            const r = runs.find((x) => x.run === id);
            return r ? tally(r) : "n/a";
          }),
          Math.min(...hits) + " to " + Math.max(...hits),
          format(
            mean(runs, (r) => r.unit),
            5,
          ),
        ];
      }),
    ),
  );
writeFileSync(new URL("README.md", base), lines.join("\n") + "\n");
