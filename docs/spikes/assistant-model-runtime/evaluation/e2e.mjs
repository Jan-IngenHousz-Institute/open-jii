import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Ledger, SpendLimit, price } from "./ledger.mjs";
import { runBatch, runTurn } from "./runner.mjs";
import { tasks, lookup, system } from "./world.mjs";

globalThis.AI_SDK_LOG_WARNINGS = false;

function responses(step, call, signed, answer = "9") {
  const id = "fc_" + step;
  const item = call
    ? {
        type: "function_call",
        status: "completed",
        name: call[0],
        arguments: JSON.stringify(call[1]),
        call_id: "call_" + step,
        id,
      }
    : {
        type: "message",
        status: "completed",
        role: "assistant",
        id,
        content: [{ type: "output_text", text: answer, annotations: [] }],
      };
  const response = {
    id: "resp_" + step,
    model: "fixture",
    created_at: 1,
    status: "completed",
    output: [item],
    usage: { input_tokens: 1000, output_tokens: 10, total_tokens: 1010 },
  };
  return [
    { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
    {
      type: "response.output_item.added",
      output_index: 0,
      item: call ? { ...item, arguments: "" } : { ...item, content: [] },
    },
    call
      ? {
          type: "response.function_call_arguments.delta",
          output_index: 0,
          item_id: id,
          delta: item.arguments,
        }
      : {
          type: "response.output_text.delta",
          output_index: 0,
          content_index: 0,
          item_id: id,
          delta: answer,
        },
    {
      type: "response.output_item.done",
      output_index: 0,
      item: signed && call ? { ...item, encrypted_content: "synthetic-" + step } : item,
    },
    { type: "response.completed", response },
  ];
}
function messages(step, call) {
  const block = call
    ? { type: "tool_use", id: "tool_" + step, name: call[0], input: {} }
    : { type: "text", text: "" };
  return [
    {
      type: "message_start",
      message: {
        id: "msg_" + step,
        model: "fixture",
        type: "message",
        role: "assistant",
        content: [],
        usage: { input_tokens: 1000, output_tokens: 0 },
      },
    },
    { type: "content_block_start", index: 0, content_block: block },
    {
      type: "content_block_delta",
      index: 0,
      delta: call
        ? { type: "input_json_delta", partial_json: JSON.stringify(call[1]) }
        : { type: "text_delta", text: "9" },
    },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: call ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 10 },
    },
    { type: "message_stop" },
  ];
}
function chat(step, call) {
  const meta = {
    id: "chat_" + step,
    model: "fixture",
    created: 1,
    object: "chat.completion.chunk",
  };
  const delta = call
    ? {
        tool_calls: [
          {
            index: 0,
            id: "call_" + step,
            type: "function",
            function: { name: call[0], arguments: JSON.stringify(call[1]) },
          },
        ],
      }
    : { content: "9" };
  return [
    {
      ...meta,
      choices: [{ index: 0, delta: { role: "assistant", ...delta }, finish_reason: null }],
    },
    { ...meta, choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }] },
    {
      ...meta,
      choices: [],
      usage: { prompt_tokens: 1000, completion_tokens: 10, total_tokens: 1010 },
    },
  ];
}
const task = tasks.find((t) => t.id === "chain-01");
const routes = ["gpt-6-2-sol", "gemini-4-neon", "claude-sonnet-5-5", "grok-4-7", "amazon-ergo-1-0"];
async function scenario(name, extra = 0, unsigned = false) {
  const ledger = new Ledger(":memory:");
  const plan = [...task.expected.calls, ...Array(extra).fill(task.expected.calls[1])];
  const seen = [];
  const isChat = /^(grok|amazon)/.test(name);
  const send = async (path, options) => {
    const b = JSON.parse(options.body),
      step = seen.length;
    const events = isChat
      ? chat(step, plan[step])
      : name.startsWith("claude")
        ? messages(step, plan[step])
        : responses(step, plan[step], name.startsWith("gemini") && !unsigned);
    seen.push({
      b,
      path,
      tags: JSON.parse(new Headers(options.headers).get("Databricks-Ai-Gateway-Request-Tags")),
    });
    const stream = events
      .map(
        (event) =>
          (isChat ? "" : "event: " + event.type + "\n") + "data: " + JSON.stringify(event) + "\n\n",
      )
      .join("");
    return new Response(stream, { headers: { "content-type": "text/event-stream" } });
  };
  const records = [];
  await runBatch({
    names: [name],
    ledger,
    stage: "r1",
    send,
    pending: () => [task],
    record: (r) => records.push(r),
  });
  assert.equal(records.length, 1);
  const [row] = records;
  if (unsigned) {
    assert.equal(row.grade.reason, "adapter");
    assert.equal(seen.length, 1);
    ledger.close();
    return;
  }
  assert.equal(row.grade.reason, "pass", name + " " + JSON.stringify(row));
  assert.equal(seen.length, plan.length + 1);
  assert.equal(
    ledger.committed,
    3000000 + row.requests.reduce((a, r) => a + price(name, 1000, 10, r.input, r.output), 0),
  );
  for (const [step, { b, path, tags }] of seen.entries()) {
    assert.equal(tags.task, task.id);
    assert.equal(tags.model, "system.ai." + name);
    assert.equal(b.model, tags.model);
    assert.ok(JSON.stringify(b).includes(system));
    assert.equal(b.tools?.length, step === 8 ? undefined : 8);
    if (isChat) {
      assert.ok(path.endsWith("/chat/completions"));
      assert.equal(b.max_tokens, 1500);
      assert.equal(b.reasoning_effort, name.startsWith("amazon") ? "medium" : undefined);
      assert.ok(!("store" in b));
      if (step < 8) assert.equal(b.parallel_tool_calls, false);
    } else if (name.startsWith("claude")) {
      assert.ok(path.endsWith("/messages"));
      assert.equal(b.output_config.effort, "medium");
      if (step < 8) assert.equal(b.tool_choice.disable_parallel_tool_use, true);
    } else {
      assert.ok(path.endsWith("/responses"));
      assert.equal(b.reasoning.effort, "medium");
      assert.ok(!("store" in b));
      if (step < 8) assert.equal(b.parallel_tool_calls, false);
      if (name.startsWith("gemini"))
        assert.deepEqual(
          b.input.filter((i) => i.type === "function_call").map((i) => i.encrypted_content),
          Array.from({ length: step }, (_, i) => "synthetic-" + i),
        );
    }
    if (step) {
      const last = isChat
        ? b.messages.at(-1)
        : (b.input?.at(-1) ?? b.messages.at(-1).content.at(-1));
      const payload = last.output ?? last.content;
      assert.deepEqual(
        JSON.parse(Array.isArray(payload) ? payload[0].text : payload),
        lookup(task, ...plan[step - 1]),
      );
    }
  }
  ledger.close();
}
for (const name of routes) {
  await scenario(name);
  await scenario(name, 5);
}
await scenario("gemini-4-neon", 0, true);
console.log(
  "Responses, Messages and Chat Completions passed, including signed replay, unsigned rejection and a text-only ninth request.",
);
const temp = mkdtempSync(join(tmpdir(), "assistant-evaluation-"));
try {
  const crashFile = join(temp, "crash.sqlite");
  const model = "gpt-6-2-sol";
  const crashed = new Ledger(crashFile);
  crashed.reserve("r1", model, "chain-01", 0, 8800, 1500);
  const held = crashed.committed;
  crashed.close();
  const resumed = new Ledger(crashFile);
  const sentTasks = [],
    outcomes = [];
  const second = tasks.find((t) => t.id === "chain-02");
  await runBatch({
    names: [model],
    stage: "r1",
    ledger: resumed,
    pending: () => [task, second],
    record: (r) => outcomes.push(r),
    send: async (path, options) => {
      const tags = JSON.parse(
        new Headers(options.headers).get("Databricks-Ai-Gateway-Request-Tags"),
      );
      const step = sentTasks.length;
      sentTasks.push(tags.task);
      const events = responses(step, second.expected.calls[step], false, "8");
      const stream = events.map((event) => "data: " + JSON.stringify(event) + "\n\n").join("");
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    },
  });
  assert.deepEqual(
    outcomes.map((r) => r.grade.reason),
    ["interrupted", "pass"],
  );
  assert.deepEqual(sentTasks, ["chain-02", "chain-02"]);
  assert.equal(
    held + outcomes[1].requests.reduce((total, r) => total + r.microUSD, 0),
    resumed.committed,
  );
  assert.equal(resumed.started("r1", model, task.id).requests, 1);
  resumed.close();

  const file = join(temp, "budget.sqlite");
  const ledger = new Ledger(file);
  const other = new Ledger(file);
  const name = "gpt-6-astra";
  assert.throws(() => ledger.planRepeats([name]), /missing tasks/);
  for (const t of tasks) {
    const id = ledger.reserve("r1", name, t.id, 0, 35000, 1500);
    if (t.id === task.id) continue;
    ledger.settle(id, 9000, 500, 35000, 1500);
    ledger.finish("r1", name, t.id, "pass");
  }
  assert.throws(() => ledger.planRepeats([name]), /missing tasks/);
  const interrupted = [];
  await runBatch({
    names: [name],
    ledger,
    stage: "r1",
    pending: () => [task],
    record: (r) => interrupted.push(r),
    send: () => assert.fail("must not resend"),
  });
  assert.equal(interrupted[0].grade.reason, "interrupted");
  const projected = ledger.planRepeats([name])[0];
  const unit = price(name, 9000, 500, 35000, 1500);
  assert.equal(projected.completed, 49);
  assert.equal(projected.measuredUSD, (49 * unit) / 1e6);
  assert.equal(projected.projectedUSD, Math.ceil(unit * 50 * 1.25) / 1e6);
  assert.equal(projected.runs, 3);
  const probe = other.reserve("probe", "claude-fable-5-2", "probe", 0, 8800, 128);
  assert.equal(ledger.committed, other.committed);
  const before = ledger.committed;
  other.settle(probe, 1500, 50, 8800, 2500);
  assert.ok(ledger.committed < before);
  // Simulate in-flight reservations from the other connection, including lost responses.
  for (let i = 0; ledger.committed < 149_950_000; i++) {
    const remaining = 150_000_000 - ledger.committed;
    if (remaining < price(name, 8192, 1500, 0, 2_000_000)) break;
    other.reserve(
      "r1",
      "claude-fable-5-2",
      "in-flight-" + i,
      0,
      remaining > 1_400_000 ? 100000 : 0,
      1500,
    );
  }
  assert.equal(ledger.planRepeats([name])[0].runs, 0);
  assert.ok(ledger.committed <= 150_000_000);
  let sent = false;
  await assert.rejects(
    runTurn({
      name,
      task: { ...task, id: "over-cap" },
      stage: "r1",
      ledger,
      send: () => {
        sent = true;
      },
    }),
    SpendLimit,
  );
  await assert.rejects(
    runBatch({
      names: [name],
      stage: "r2",
      ledger,
      send: () => {
        sent = true;
      },
      pending: () => [task],
      record: () => {},
    }),
    SpendLimit,
  );
  assert.equal(sent, false);
  other.close();
  ledger.close();
  const restarted = new Ledger(file);
  assert.throws(
    () => restarted.reserve("probe", "claude-fable-5-2", "more", 0, 35000, 128),
    SpendLimit,
  );
  restarted.close();
} finally {
  rmSync(temp, { recursive: true, force: true });
}
console.log(
  "Shared cap, usage settlement, interrupted-task recovery, 50-outcome gate and repeat trimming passed.",
);
