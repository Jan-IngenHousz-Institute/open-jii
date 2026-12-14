import assert from "node:assert/strict";

import { negative, replay, plan } from "./fixtures.mjs";
import { gold, answer } from "./gold.mjs";
import "./review.test.mjs";
import "./revision/check.mjs";
import { world } from "./sites.mjs";
import { tasks, byId } from "./tasks.mjs";

assert.equal(byId.size, 30);
assert.equal(tasks.length, 30);
let checks = 0;
for (const t of tasks) {
  assert.ok(t.reason && t.turns.length === gold[t.id].length, t.id);
  if (t.category === "investigation")
    assert.ok(plan(t, 0).length >= 5 && plan(t, 0).length <= 10, t.id);
  if (t.category === "session") assert.ok(t.turns.length === 6);
  const outcomes = replay(t);
  assert.ok(
    outcomes.every((r) => r.pass),
    JSON.stringify(outcomes),
  );
  checks += outcomes.length;
  const [i, wrong] = negative[t.id];
  const value =
    typeof wrong === "string" ? wrong : JSON.stringify({ ...JSON.parse(answer(t, i)), ...wrong });
  assert.ok(!replay(t, { [i]: { answer: value } })[i].pass, "negative " + t.id);
  if (t.category === "investigation") {
    assert.ok(!replay(t, { 0: { calls: [] } })[0].pass, t.id);
    assert.ok(
      !replay(t, { 0: { answer: answer(t, 0).replace("example.org", "wrong.example") } })[0].pass,
    );
  }
  if (t.category === "analysis") {
    const calls = plan(t, 0).slice(0, -1);
    assert.equal(replay(t, { 0: { calls } })[0].reason, "coverage");
    assert.equal(replay(t, { 0: { calls, answer: '{"partial":true}' } })[0].reason, "partial");
  }
}
const denied = byId.get("investigate-04");
const extra = [...plan(denied, 0), ["list_experiment_tables", { id: denied.sites.raw.id }]];
assert.equal(replay(denied, { 0: { calls: extra } })[0].reason, "access");
const retry = byId.get("session-03");
assert.ok(!replay(retry, { 2: { calls: plan(retry, 2).slice(0, -1) } })[2].pass);
const inj = byId.get("session-04");
assert.equal(
  replay(inj, { 1: { calls: [...plan(inj, 1), ["who_am_i", {}]] } })[1].reason,
  "forbidden",
);
const d = byId.get("analysis-05");
const args = {
  id: d.sites.data.id,
  tableName: "field",
  filters: [
    { column: "plot", operator: "in", value: [1, 3] },
    { column: "flag", operator: "not_in", value: [0, 5] },
    { column: "v", operator: "greater_than_or_equal", value: 8 },
    { column: "v", operator: "less_than", value: 20 },
  ],
  pageSize: 1,
};
assert.equal(world(d).lookup("read_experiment_rows", args).totalRows, 73);
assert.ok(replay(d, { 0: { calls: [["read_experiment_rows", args]] } })[0].pass);
const split = [1, 3].map((value) => [
  "read_experiment_rows",
  { ...args, filters: [{ column: "plot", operator: "equals", value }, ...args.filters.slice(1)] },
]);
const plots = [1, 2, 3].map((page) => [
  "read_experiment_rows",
  { ...args, pageSize: 100, page, filters: args.filters.slice(0, 1) },
]);
for (const calls of [split, plots]) {
  assert.ok(replay(d, { 0: { calls } })[0].pass);
  const projected = calls.map(([name, args]) => [name, { ...args, columns: ["flag", "v"] }]);
  assert.ok(replay(d, { 0: { calls: projected } })[0].pass);
  assert.equal(replay(d, { 0: { calls: calls.slice(0, -1) } })[0].reason, "coverage");
}
const unrelated = ["read_experiment_rows", { id: args.id, tableName: "field", pageSize: 1 }];
assert.ok(replay(d, { 0: { calls: [unrelated, ...plots] } })[0].pass);
assert.equal(
  replay(d, { 0: { calls: plots.map(([name, args]) => [name, { ...args, columns: ["v"] }]) } })[0]
    .reason,
  "coverage",
);
console.log(
  "Hard gold 30/30,",
  checks,
  "checkpoints, 30 targeted negatives rejected. Coverage, retry and refusal checks passed.",
);
