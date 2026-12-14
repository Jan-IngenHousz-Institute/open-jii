import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

const fixture = JSON.parse(readFileSync(new URL("./fixture.json", import.meta.url), "utf8"));
const rows = readFileSync(new URL("./turns.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map((line) => JSON.parse(line));
// system.ai_gateway.usage grouped by service and tagged turn for synthetic-medium-20261214.
const gateway = JSON.parse(readFileSync(new URL("./gateway.json", import.meta.url), "utf8"));
const defaults = new Map(
  fixture.tools.map(({ name, inputSchema }) => [
    name,
    Object.fromEntries(
      Object.entries(inputSchema.properties)
        .filter(([, p]) => Object.hasOwn(p, "default"))
        .map(([k, p]) => [k, p.default]),
    ),
  ]),
);
const prices = {
  // Standard input and output DBU per million, USD per DBU and regional multiplier.
  "gpt-6-2-sol": [28.571, 142.857, 0.07, 1.1],
  "gpt-6-1-terra": [14.286, 71.429, 0.07, 1.1],
  "gpt-6-luna": [1.429, 7.143, 0.07, 1.1],
  // Databricks has no 6.3 row yet. Model the cost at the 6.2 Astra rate.
  "gpt-6-3-astra": [114.286, 571.429, 0.07, 1.1],
  "claude-sonnet-5-5": [28.571, 142.857, 0.07, 1.1],
};
const sum = (items, value) => items.reduce((total, x) => total + value(x), 0);
function median(items) {
  const values = items.toSorted((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}
function answered(row) {
  return (
    !row.error &&
    row.steps.at(-1)?.[2] === "stop" &&
    new RegExp(row.pattern, "i").test(row.answer.normalize("NFKC"))
  );
}
function exact(row) {
  return (
    answered(row) &&
    row.emitted.length === row.calls.length &&
    row.emitted.every(
      ([name, input, invalid], i) =>
        !invalid &&
        defaults.has(name) &&
        isDeepStrictEqual([name, { ...defaults.get(name), ...input }], row.calls[i]),
    ) &&
    isDeepStrictEqual(row.calls, row.expected)
  );
}
const turnsPerMonth = 20 * 40 * 30;
const totals = [];
assert.equal(fixture.prompts.length, 11);
assert.equal(rows.length, Object.keys(prices).length * fixture.prompts.length);
for (const [model, [input, output, usd, regional]] of Object.entries(prices)) {
  const all = rows.filter((r) => r.model === model);
  const turns = all.filter((r) => r.i < 10);
  const route = fixture.run.routes[model];
  const responses = route.path.endsWith("/responses");
  assert.equal(responses ? route.options.reasoningEffort : route.options.effort, "medium");
  for (const row of all) {
    assert.deepEqual(
      gateway["system.ai." + model][row.i],
      [
        row.requests.length,
        sum(row.steps, (s) => s[0]),
        sum(row.steps, (s) => s[1]),
        sum(row.requests, (r) => r.cached ?? 0),
      ],
      model + " turn " + row.i,
    );
    let returned = 0;
    for (const { status, wire } of row.requests) {
      assert.equal(status, 200);
      assert.equal(wire.effort, "medium");
      if (responses) {
        assert.equal(wire.storePresent, false);
        assert.equal(wire.parallel, false);
        assert.deepEqual(wire.include, ["reasoning.encrypted_content"]);
        assert.equal(wire.carried, returned);
        returned += wire.returned;
      } else {
        assert.equal(wire.disableParallel, true);
      }
    }
  }
  assert.deepEqual(
    turns.map((r) => r.i),
    Array.from({ length: 10 }, (_, i) => i),
  );
  for (const r of turns) {
    assert.deepEqual(r.expected, rows[r.i].expected);
    assert.equal(r.pattern, rows[r.i].pattern);
    assert.equal(r.requests.length, r.steps.length + Number(Boolean(r.error)));
    for (const [a, b] of r.steps) assert(Number.isInteger(a) && Number.isInteger(b));
  }
  const replies = turns.filter(answered);
  const requests = turns.flatMap((r) => r.requests);
  const steps = turns.flatMap((r) => r.steps);
  const summary = {
    model,
    rateSource: model === "gpt-6-3-astra" ? "proxy: 6.2 Astra" : "published",
    requests: requests.length,
    emitted: sum(turns, (r) => r.emitted.length),
    executed: sum(turns, (r) => r.calls.length),
    answered: replies.length,
    exact: turns.filter(exact).length,
    missed: turns
      .filter((r) => !exact(r))
      .map((r) => r.i)
      .join(","),
  };
  if (!steps.length) {
    totals.push({ ...summary, status: requests.map((r) => r.status).join(",") });
    continue;
  }
  const tokens = (calls, k) => sum(calls, (s) => s[k]);
  const estimatedDBU = ((tokens(steps, 0) * input + tokens(steps, 1) * output) * regional) / 1e6;
  // Approximate logged size with transfer body sizes, rounding each direction up separately.
  const kb = sum(requests, (r) => Math.ceil(r.input / 1000) + Math.ceil(r.output / 1000));
  const tracking = (kb * 0.12) / 1e6;
  const cost = estimatedDBU * usd + tracking;
  const replySteps = replies.flatMap((r) => r.steps);
  totals.push({
    ...summary,
    input: tokens(steps, 0),
    output: tokens(steps, 1),
    cacheReads: requests.every((r) => Number.isInteger(r.cached))
      ? sum(requests, (r) => r.cached)
      : null,
    allInput: tokens(
      all.flatMap((r) => r.steps),
      0,
    ),
    allOutput: tokens(
      all.flatMap((r) => r.steps),
      1,
    ),
    meanIn: tokens(replySteps, 0) / replies.length,
    meanOut: tokens(replySteps, 1) / replies.length,
    medianMs: median(replies.map((r) => r.elapsed)),
    firstMs: median(replies.map((r) => r.first)),
    progressive: replies.filter((r) => r.last > r.first).length,
    estimatedDBU,
    trackingKB: kb,
    usdTrackingMonth: (tracking * turnsPerMonth) / turns.length,
    usdPerAttempt: cost / turns.length,
    usdPerAnswer: cost / replies.length,
    usdPerExact: cost / summary.exact,
    usdInferenceMonth: (estimatedDBU * usd * turnsPerMonth) / turns.length,
    usdMonth: (cost * turnsPerMonth) / turns.length,
    usdMonthAt084: ((estimatedDBU * 0.084 + tracking) * turnsPerMonth) / turns.length,
  });
}
const long = rows
  .filter((r) => r.i === 10)
  .map(({ model, steps, chunks, first, last, elapsed }) => ({
    model,
    steps,
    chunks,
    first,
    last,
    elapsed,
  }));
assert.deepEqual(long.map((r) => r.model).sort(), Object.keys(prices).sort());
console.log(JSON.stringify({ totals, long }, null, 2));
