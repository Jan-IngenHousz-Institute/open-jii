import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { plan } from "./fixtures.mjs";
import { revised } from "./revision/tasks.mjs";
import { world } from "./sites.mjs";
import { tasks, byId } from "./tasks.mjs";

const req = createRequire(new URL("../../../../../apps/backend/package.json", import.meta.url));
const api = (path) => req("@repo/api/domains/" + path + ".tools.schema");
const exp = api("experiment/data/experiment-data");
const outputs = {
  search: api("search/search").zSearchToolOutput,
  fetch: api("search/fetch").zFetchToolOutput,
  list_experiments: api("experiment/experiment").zListExperimentsToolOutput,
  list_experiment_tables: exp.zListExperimentTablesToolOutput,
  read_experiment_rows: exp.zReadExperimentRowsToolOutput,
};
for (const task of new Set([...tasks, ...revised])) {
  const env = world(task);
  for (const [index] of task.turns.entries()) {
    for (const [name, args] of plan(task, index)) {
      const result = env.lookup(name, args);
      if (result.error) assert.match(result.error, /^(Permission denied|Temporary read)/u);
      else outputs[name].parse(result);
    }
  }
  for (const s of Object.values(task.sites)) {
    const search = env.lookup("search", { query: s.name });
    outputs.search.parse(search);
    assert.ok(search.results.some((r) => r.id === s.id));
    outputs.fetch.parse(env.lookup("fetch", { id: s.id }));
  }
}
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => sum(xs) / xs.length;
const variance = (xs) => sum(xs.map((x) => (x - mean(xs)) ** 2)) / (xs.length - 1);
const rows = (n) => byId.get("analysis-0" + n).sites.data.tables.field;
function confirm(n, computed) {
  const t = byId.get("analysis-0" + n).turns[0];
  for (const [k, v] of Object.entries(computed)) {
    if (Array.isArray(v)) assert.deepEqual(v, t.facts[k]);
    else assert.ok(Math.abs(v - t.facts[k]) < 1e-7, n + " " + k);
  }
}
confirm(
  1,
  Object.fromEntries(
    Object.entries(Object.groupBy(rows(1), (r) => r.group)).map(([k, rs]) => [
      k,
      mean(rs.map((r) => r.value)),
    ]),
  ),
);
const sample = (arm) =>
  rows(2)
    .filter((r) => r.arm === arm)
    .map((r) => r.yield);
const a = sample("A"),
  b = sample("B");
confirm(2, {
  nA: a.length,
  nB: b.length,
  t: (mean(a) - mean(b)) / Math.sqrt(variance(a) / a.length + variance(b) / b.length),
});
const xy = rows(3),
  xbar = mean(xy.map((r) => r.x)),
  ybar = mean(xy.map((r) => r.y));
const slope =
  sum(xy.map((r) => (r.x - xbar) * (r.y - ybar))) / sum(xy.map((r) => (r.x - xbar) ** 2));
confirm(3, { slope, intercept: ybar - xbar * slope });
const sorted = rows(4)
  .map((r) => r.value)
  .sort((a, b) => a - b);
function q(p) {
  const index = (sorted.length - 1) * p;
  return sorted[Math.floor(index)] * (1 - (index % 1)) + sorted[Math.ceil(index)] * (index % 1);
}
const Q1 = q(0.25),
  Q3 = q(0.75),
  iqr = Q3 - Q1;
confirm(4, { Q1, Q3, outliers: sorted.filter((x) => x < Q1 - 1.5 * iqr || x > Q3 + 1.5 * iqr) });
confirm(5, {
  count: rows(5).filter(
    (r) => (r.plot === 1 || r.plot === 3) && r.flag !== 0 && r.flag !== 5 && r.v >= 8 && r.v < 20,
  ).length,
});
const flax = byId.get("investigate-06");
const oldest = flax.sites.series.tables.readings.toSorted((a, b) => a.sequence - b.sequence)[0];
assert.equal(
  oldest.cm + flax.sites.log.tables.adjustments.find((r) => r.code === oldest.code).adjustment,
  flax.turns[0].facts.cm,
);
console.log("Repository output schemas and independent numerical checks passed.");
