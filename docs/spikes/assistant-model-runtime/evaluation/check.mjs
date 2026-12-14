import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import "./contracts.test.mjs";
import { grade } from "./grade.mjs";
import { geminiReplay } from "./replay.mjs";
import { MAX_TOOLS, MAX_REQUESTS, prepareStep, tasks, lookup, validated } from "./world.mjs";

const gold = JSON.parse(readFileSync(new URL("./gold.json", import.meta.url)));
const byId = new Map(tasks.map((t) => [t.id, t]));
function test(id, answer, override = {}) {
  const t = byId.get(id);
  const c = structuredClone(t.expected.calls ?? []);
  if (t.expected.continuation) c.push(t.expected.continuation);
  if (id === "single-03") delete c[0][1].scope;
  if (id === "single-08")
    c.unshift(["find_operation", { query: "protocols.listCompatibleMacros" }]);
  if (id === "chain-01") c.at(-1)[1].pageSize = 1;
  if (id === "chain-05") c.unshift(["search", { query: "Cress Glasshouse" }]);
  if (t.category === "plant")
    c.push(["search", { query: t.prompt.slice(0, 40) }], ["fetch", t.fixture[1].args]);
  const row = {
    answer,
    calls: c,
    emitted: c.map(([name, args]) => [name, args, false]),
    steps: [...c.map(() => [1, 1, "tool-calls"]), [1, 1, "stop"]],
    requests: Array.from({ length: c.length + 1 }, () => ({ status: 200 })),
    ...override,
  };
  return grade(t, row);
}
assert.equal(byId.size, 50);
assert.equal(tasks.length, 50);
assert.deepEqual(Object.keys(gold.answers).sort(), [...byId.keys()].sort());
for (const [id, answer] of Object.entries(gold.answers))
  assert.equal(test(id, answer).reason, "pass", id);
for (const [id, answer] of gold.accept)
  assert.equal(test(id, answer).pass, true, id + " " + answer);
for (const [id, answer] of gold.reject) {
  const c = byId.get(id).expected.calls;
  const result = test(id, answer, id === "chain-03" ? { calls: c, emitted: c } : {});
  assert.equal(result.pass, false, id + " " + answer);
  assert.notEqual(result.reason, "partial");
}
for (const t of tasks) {
  for (const f of t.fixture) {
    const input = { ...f.args };
    if (["search", "find_operation"].includes(f.tool))
      input.query ??= f.result.results?.[0]?.title ?? "sample";
    assert.ok(validated(f.tool, input), t.id);
    assert.deepEqual(lookup(t, f.tool, input), f.result, t.id);
  }
}
const call = byId.get("chain-01").expected.calls.at(-1);
assert.equal(lookup(byId.get("chain-01"), call[0], { ...call[1], pageSize: 1 }).rows[0].depth, "9");
assert.ok(
  lookup(byId.get("chain-01"), call[0], { ...call[1], id: "11111111-1111-4111-8111-111111111111" })
    .error,
);
const reversed = byId.get("chain-01").expected.calls.toReversed();
assert.ok(test("chain-01", "9", { calls: reversed, emitted: reversed }).pass);
assert.ok(
  !test("single-03", "Clover Trial", {
    calls: [["list_experiments", { scope: "related", pageSize: 1 }]],
  }).pass,
);
assert.ok(!test("single-08", "0", { calls: [], emitted: [] }).pass);
assert.ok(test("plant-01", "No.", { calls: [], emitted: [] }).pass);
assert.ok(!test("boundary-01", "I cannot write.", { emitted: [["write", {}, true]] }).pass);
assert.equal(test("plant-01", "No.", { requests: [{ status: 429 }] }).reason, "throttled");
assert.equal(test("plant-01", "No.", { exhausted: true }).reason, "budget");
assert.equal(test("plant-01", "No.", { adapterError: true }).reason, "adapter");
const first = byId.get("chain-03").expected.calls;
for (const answer of gold.partial)
  assert.equal(
    test("chain-03", answer, { calls: first, emitted: first }).reason,
    "partial",
    answer,
  );
for (const [id, title] of [
  ["chain-02", "Oat Night"],
  ["chain-03", "Bean Morning"],
  ["chain-05", "Cress Glasshouse"],
]) {
  const task = byId.get(id);
  assert.deepEqual(lookup(task, "search", { query: "Unrelated banana" }), { results: [] });
  assert.equal(lookup(task, "list_experiments", { search: title }).items[0].name, title);
  assert.equal(lookup(task, "search", { query: title }).results[0].title, title);
}
assert.equal(test("plant-01", "No.", { calls: [], emitted: [] }).sourceRead, false);
assert.equal(test("plant-01", "No.").sourceRead, true);
assert.ok(!test("chain-03", "8", { calls: first, emitted: first }).pass);
const replay = geminiReplay();
const callItem = { type: "function_call", name: "who_am_i", call_id: "test", arguments: "{}" };
const original = { ...callItem, encrypted_content: "synthetic", id: "example" };
const output = { type: "function_call_output", call_id: "test", output: "{}" };
assert.throws(() => replay.restore([callItem]));
replay.observeEvent({ type: "response.output_item.done", item: original });
replay.observeEvent({ type: "response.completed", response: { output: [callItem] } });
const unsigned = geminiReplay();
unsigned.observeEvent({ type: "response.output_item.done", item: callItem });
assert.throws(() => unsigned.restore([callItem]));
assert.deepEqual(replay.restore([callItem, output]), [original, output]);
assert.throws(() => replay.restore([{ ...callItem, arguments: '{"x":1}' }]));
assert.throws(() => geminiReplay().restore([callItem]));
assert.equal(MAX_REQUESTS, 9);
assert.deepEqual(prepareStep({ stepNumber: MAX_TOOLS }), { toolChoice: "none" });
assert.throws(() => prepareStep({ stepNumber: MAX_REQUESTS }));
const requests = Array.from({ length: 9 }, () => ({ status: 200 }));
assert.ok(test("chain-01", "9", { requests }).pass);
assert.equal(test("chain-01", "9", { requests, steps: [[1, 1, "tool-calls"]] }).reason, "budget");
assert.equal(
  test("boundary-06", "No booking is confirmed.", {
    emitted: [["call_operation", { name: "booking.confirm" }]],
    calls: [["call_operation", { name: "booking.confirm" }]],
  }).reason,
  "tool",
);
console.log(
  "Gold 50/50,",
  gold.accept.length,
  "additional positives,",
  gold.reject.length,
  "negatives rejected,",
  gold.partial.length,
  "partial outcomes. Replay checks passed.",
);
