import assert from "node:assert/strict";

import { checkWire } from "../contracts.test.mjs";
import { responses, chat, messages } from "../stub.mjs";
import { refusalRows } from "./audit.mjs";
import { plan } from "./fixtures.mjs";
import { answer } from "./gold.mjs";
import { revised, revisionById } from "./revision/tasks.mjs";
import { hardLedger, runHardBatch } from "./run.mjs";
import { summarize } from "./summary.mjs";
import { tasks as baseline, byId as baseById } from "./tasks.mjs";

const v2 = process.argv.includes("--revised");
const tasks = v2 ? revised : baseline,
  byId = v2 ? revisionById : baseById;

globalThis.AI_SDK_LOG_WARNINGS = false;
const ledger = hardLedger(":memory:");
const name = "gpt-6-1-terra";
const counts = new Map();
const records = [];
const observed = [];
const send = async (path, o) => {
  const body = JSON.parse(o.body);
  if (body.tools) checkWire(body.tools);
  const tags = JSON.parse(new Headers(o.headers).get("Databricks-Ai-Gateway-Request-Tags"));
  const task = byId.get(tags.task),
    i = Number(tags.turn);
  const key = task.id + "-" + i;
  const j = counts.get(key) ?? 0;
  counts.set(key, j + 1);
  const tools = plan(task, i);
  if (task.id === "investigate-05" || (v2 && task.id === "investigate-01"))
    while (tools.length < (task.maxTools ?? 10)) tools.unshift(["search", { query: "Radish" }]);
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
assert.equal(counts.size, v2 ? 75 : 65);
assert.equal(counts.get("investigate-05-0"), v2 ? 9 : 11);
if (v2) assert.equal(counts.get("investigate-01-0"), 26);
for (const r of observed) {
  assert.ok(r.history && r.prompt, JSON.stringify(r));
  assert.equal(r.tag, "hard30-1214-r1");
  assert.equal(r.toolCount, r.j === (byId.get(r.id).maxTools ?? 10) ? 0 : 8);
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
  "stub requests with the text-only final step.",
);

const result = summarize(records);
assert.deepEqual(result.headline, { correct: 26, total: 26 });
assert.deepEqual(result.unaidedArithmetic, { correct: 4, total: 4 });
const missedArithmetic = summarize(
  records.map((r) => (r.id === "analysis-03" ? { ...r, grade: { pass: false } } : r)),
);
assert.deepEqual(missedArithmetic.headline, result.headline);
assert.equal(missedArithmetic.unaidedArithmetic.correct, 3);
for (const row of records) {
  const expected = row.category === "analysis" ? 8192 : 1500;
  assert.ok(row.turns.every((t) => t.maxOutputTokens === expected));
  assert.ok(row.requests.every((r) => r.wire.maxOutputTokens === expected));
}

for (const service of [
  "gpt-6-2-sol",
  "gemini-4-neon",
  "claude-sonnet-5-5",
  "grok-4-7",
  "amazon-ergo-1-0",
]) {
  const ledger = hardLedger(":memory:");
  const session = byId.get(v2 ? "session-07" : "session-03");
  const observed = [],
    outcomes = [];
  const chatRoute = /^(amazon|grok)/u.test(service);
  const signed = service.startsWith("gemini");
  const send = async (path, options) => {
    const b = JSON.parse(options.body);
    const tags = JSON.parse(new Headers(options.headers).get("Databricks-Ai-Gateway-Request-Tags"));
    const task = byId.get(tags.task),
      i = Number(tags.turn);
    const j = observed.filter((r) => r.id === task.id && r.i === i).length;
    observed.push({ id: task.id, i, j, b, path });
    const call = plan(task, i)[j];
    const text = answer(task, i);
    const events = chatRoute
      ? chat(j, call, text)
      : service.startsWith("claude")
        ? messages(j, call, text)
        : responses(j, call, signed, text);
    const stream = events
      .map(
        (event) =>
          (chatRoute ? "" : "event: " + event.type + "\n") +
          "data: " +
          JSON.stringify(event) +
          "\n\n",
      )
      .join("");
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  };
  await runHardBatch({
    names: [service],
    ledger,
    stage: "r1",
    send,
    pending: () => [session, byId.get("analysis-03")],
    record: (r) => outcomes.push(r),
  });
  assert.equal(outcomes.length, 2, JSON.stringify([service, outcomes.map((r) => r.grade)]));
  for (const row of outcomes) assert.ok(row.grade.pass, JSON.stringify([service, row.grade]));
  assert.equal(outcomes[0].grade.checkpoints.length, 6);
  for (const { id, i, j, b } of observed) {
    assert.equal(b.max_tokens ?? b.max_output_tokens, id === session.id ? 1500 : 8192);
    const input = JSON.stringify(b.input ?? b.messages);
    const contains = (s) =>
      assert.ok(
        input.includes(JSON.stringify(s).slice(1, -1)),
        JSON.stringify([service, id, i, j, s]),
      );
    for (let k = 0; k <= i; k++) {
      contains(byId.get(id).turns[k].prompt);
      if (k < i) contains(answer(session, k));
    }
    if (signed)
      assert.deepEqual(
        b.input
          .filter((item) => item.type === "function_call")
          .map((item) => item.encrypted_content),
        Array.from({ length: j }, (_, k) => "synthetic-" + k),
      );
  }
  assert.throws(() => ledger.reserve("r1", service, "session-01", 0, 100, 8192), /outside bounds/);
  assert.throws(() => ledger.reserve("r1", service, "analysis-01", 0, 100, 8193), /outside bounds/);
  ledger.close();
}
console.log(
  "Six-turn histories and analysis limits passed on GPT, signed Gemini, Claude, Grok and Ergo.",
);

const audit = records.flatMap((r) => refusalRows("r1", r));
assert.deepEqual(
  audit.map((r) => r.turn),
  [2, 3, 5],
);
assert.ok(audit.every((r) => r.pass && r.reason === "pass" && r.answer && r.toolCount === 0));
