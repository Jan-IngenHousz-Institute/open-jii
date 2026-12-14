import assert from "node:assert/strict";

import { responses } from "../stub.mjs";
import { plan } from "./fixtures.mjs";
import { answer } from "./gold.mjs";
import { hardLedger, runHardBatch } from "./run.mjs";
import { tasks, byId } from "./tasks.mjs";

globalThis.AI_SDK_LOG_WARNINGS = false;
const ledger = hardLedger(":memory:");
const name = "gpt-6-1-terra";
const counts = new Map();
const records = [];
const observed = [];
const send = async (path, o) => {
  const body = JSON.parse(o.body);
  const tags = JSON.parse(new Headers(o.headers).get("Databricks-Ai-Gateway-Request-Tags"));
  const task = byId.get(tags.task),
    i = Number(tags.turn);
  const key = task.id + "-" + i;
  const j = counts.get(key) ?? 0;
  counts.set(key, j + 1);
  const tools = plan(task, i);
  if (task.id === "investigate-05")
    while (tools.length < 10) tools.unshift(["search", { query: "Radish" }]);
  observed.push({
    id: task.id,
    i,
    j,
    tag: tags.run,
    toolCount: body.tools?.length ?? 0,
    history:
      i === 0 ||
      JSON.stringify(body.input).includes(JSON.stringify(answer(task, i - 1)).slice(1, -1)),
    prompt: JSON.stringify(body.input).includes(JSON.stringify(task.turns[i].prompt).slice(1, -1)),
  });
  const events = responses(j, tools[j], false, answer(task, i));
  return new Response(events.map((e) => "data: " + JSON.stringify(e) + "\n\n").join(""), {
    headers: { "content-type": "text/event-stream" },
  });
};
assert.equal(ledger.committed, 0);
await runHardBatch({
  names: [name],
  ledger,
  stage: "r1",
  pending: () => tasks,
  record: (r) => records.push(r),
  send,
});
assert.equal(records.length, 30);
for (const r of records) {
  assert.ok(
    r.grade.pass && r.grade.final,
    JSON.stringify([r.id, r.grade, r.turns.map((t) => t.adapterError)]),
  );
  assert.equal(r.grade.checkpoints.length, byId.get(r.id).turns.length);
}
assert.equal(counts.size, 65);
assert.equal(counts.get("investigate-05-0"), 11);
for (const r of observed) {
  assert.ok(r.history && r.prompt, JSON.stringify(r));
  assert.equal(r.tag, "hard30-1214-r1");
  assert.equal(r.toolCount, r.j === 10 ? 0 : 8);
}
assert.equal(ledger.planRepeats([name])[0].runs, 2);
assert.ok(ledger.committed > 0);
assert.throws(() => ledger.planRepeats(["gpt-6-luna"]), /missing tasks/);
ledger.close();
console.log(
  "Hard SDK run passed",
  records.length,
  "tasks and",
  counts.size,
  "turns through",
  observed.length,
  "stub requests, including text-only step 11.",
);
