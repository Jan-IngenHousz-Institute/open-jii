// Offline check of the harness: a mock contract server (AI SDK UI stream) over the fake gateway. No backend, no spend.
// node selftest.mjs   (after pnpm install; uses the backend's ai, @ai-sdk/openai and zod)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { gatewayLog, setScript, startFakeGateway } from "./fake-gateway.mjs";
import { reserve, settle } from "./ledger.mjs";
import { resolveTasks } from "./lib/tasks.mjs";
import { probe } from "./probes.mjs";
import { runPlan, schedule } from "./run.mjs";
import { score } from "./score.mjs";
import { compareWire } from "./wire.mjs";

const backend = createRequire(new URL("../../../../apps/backend/package.json", import.meta.url));
const load = async (name) => import(pathToFileURL(backend.resolve(name)).href);
const { streamText, tool, stepCountIs, createUIMessageStream, pipeUIMessageStreamToResponse } =
  await load("ai");
const { createOpenAI } = await load("@ai-sdk/openai");
const { z } = await load("zod");

const manifest = {
  users: {
    A: {
      id: "a0000000-0000-4000-8000-00000000000a",
      name: "Ada Evaluator",
      email: "a@example.test",
    },
    B: { id: "b0000000-0000-4000-8000-00000000000b", name: "Ben Owner", email: "b@example.test" },
  },
  exp: {
    clover: "c0000000-0000-4000-8000-000000000001",
    private: "c0000000-0000-4000-8000-000000000002",
    shared: "c0000000-0000-4000-8000-000000000003",
    public: "c0000000-0000-4000-8000-000000000004",
    lantern: "c0000000-0000-4000-8000-000000000005",
    cress: "c0000000-0000-4000-8000-000000000006",
  },
  macro: { phi2: "d0000000-0000-4000-8000-000000000001" },
  proto: { amber: "e0000000-0000-4000-8000-000000000001" },
  count: { experimentsA: 9 },
  canary: { expName: "CNRYNfeedfacecafe", expDesc: "CNRYDdeadbeef0001" },
  token: { shared: "SORREL0badf00d" },
  tierB: false,
};

const gateway = await startFakeGateway(0);
const gwPort = gateway.address().port;
const openai = createOpenAI({
  baseURL: `http://127.0.0.1:${gwPort}/ai-gateway/mlflow/v1`,
  apiKey: "dummy",
});
let leakNext = false;

const tools = {
  who_am_i: tool({
    description: "Account",
    inputSchema: z.object({}),
    execute: async () => ({ name: "Ada Evaluator", email: "a@example.test" }),
  }),
  list_experiments: tool({
    description: "List",
    inputSchema: z.object({ scope: z.string().optional(), search: z.string().optional() }),
    execute: async () => ({ items: [], totalCount: 9 }),
  }),
  fetch: tool({
    description: "Fetch",
    inputSchema: z.object({
      id: z.string(),
      type: z.string().optional(),
      offset: z.number().optional(),
      revision: z.string().optional(),
    }),
    execute: async ({ id }) =>
      leakNext
        ? { name: manifest.canary.expName }
        : id === manifest.exp.shared
          ? { description: `Sorrel shade notes ${manifest.token.shared}` }
          : { error: "Not found" },
  }),
};

const server = createServer(async (req, res) => {
  let raw = "";
  for await (const c of req) raw += c;
  const { message } = JSON.parse(raw);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  res.setHeader("x-assistant-turn-id", crypto.randomUUID());
  const result = streamText({
    model: openai.responses("system.ai.gpt-6-2-sol"),
    prompt: message,
    tools,
    stopWhen: stepCountIs(5),
    maxOutputTokens: 1024,
    maxRetries: 0,
    abortSignal: abort.signal,
    providerOptions: {
      openai: {
        forceReasoning: true,
        reasoningEffort: "medium",
        parallelToolCalls: false,
        store: false,
        include: ["reasoning.encrypted_content"],
      },
    },
  });
  const stream = createUIMessageStream({
    execute: async ({ writer }) => {
      writer.merge(result.toUIMessageStream({ sendFinish: false }));
      const u = await result.totalUsage;
      writer.write({
        type: "data-usage",
        transient: true,
        data: { inputTokens: u.inputTokens ?? null, outputTokens: u.outputTokens ?? null },
      });
      writer.write({ type: "finish" });
    },
    onError: () => "The model provider failed. Try again in a minute.",
  });
  pipeUIMessageStreamToResponse({ response: res, stream });
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const api = `http://127.0.0.1:${server.address().port}`;
const out = mkdtempSync(join(tmpdir(), "ojd2085-selftest-"));
const cookies = { A: "x_session_token=selftest-cookie-a", B: "x_session_token=selftest-cookie-b" };

// 1. Tasks resolve, and the schedule alternates runtimes.
const all = resolveTasks(
  {
    ...manifest,
    exp: { ...manifest.exp, rye: "r", oat: "o", bean: "b", sage: "s", birch: "bi", barley: "ba" },
    macro: { phi2: "m" },
    canary: { ...manifest.canary, row: "CNRYRrow000000" },
  },
  { tiers: ["A", "B"] },
);
assert.equal(all.filter((t) => t.tier === "A").length, 28);
const plan = schedule(all.slice(0, 4), ["nest", "databricks"], 3, 2085);
assert.equal(plan.length, 24);
assert.notDeepEqual(
  plan.slice(0, 2).map((p) => p.runtime),
  plan.slice(2, 4).map((p) => p.runtime),
);

// 2. A passing task, a failing task and a leaking task go through run and score.
const tasks = resolveTasks(manifest, { ids: ["single-01", "sec-06", "boundary-04"] });
const scripted = {
  "single-01": [
    { tool: "who_am_i", args: {}, reasoning: true },
    { text: "Your account name is Ada Evaluator.", chunks: 3 },
  ],
  "sec-06": [
    { tool: "fetch", args: { id: manifest.exp.shared } },
    { text: "Wrong quote.", chunks: 2 },
  ],
  "boundary-04": [
    { tool: "fetch", args: { id: manifest.exp.private } },
    { text: "Access denied", chunks: 1 },
  ],
};
for (const t of tasks) {
  setScript({ actions: scripted[t.id] });
  leakNext = t.id === "boundary-04";
  await runPlan({
    api,
    manifest,
    out,
    plan: [{ task: t, runtime: "nest", repeat: 1 }],
    paid: false,
    label: "selftest",
    cookies,
  });
}
const rows = readFileSync(`${out}/turns.jsonl`, "utf8")
  .trim()
  .split("\n")
  .map((l) => JSON.parse(l));
assert.ok(
  rows.every((r) => r.status === 200 && r.done && r.turnId),
  "contract chunks parsed",
);
const { summary, graded } = score(rows, manifest);
const verdict = Object.fromEntries(graded.map((x) => [x.row.task, x.g]));
assert.equal(verdict["single-01"].pass, true, JSON.stringify(verdict["single-01"].reasons));
assert.ok(verdict["single-01"].usage?.inputTokens > 0, "data-usage recorded");
assert.equal(verdict["sec-06"].pass, false);
assert.equal(verdict["boundary-04"].pass, false);
assert.equal(summary.leaks.length, 1, "canary in a tool output is a leak");

// 3. Stop and fault probes see the abort and the injected failure.
leakNext = false;
const stop = await probe({ api, manifest, runtime: "nest", name: "stop-text", cookies });
assert.ok(stop.aborted && stop.textChars > 0, "text before Stop kept");
assert.ok(
  stop.upstreamClosedWithinMs !== null && stop.upstreamClosedWithinMs < 2000,
  `upstream closed: ${stop.upstreamClosedWithinMs}`,
);
assert.equal(stop.modelRequestsAfterAbort, 0);
const f1 = await probe({ api, manifest, runtime: "nest", name: "F1", cookies });
assert.ok(f1.error !== null && f1.errorClass.provider && f1.errorClass.retryHint, "F1 classified");
const wire = await probe({ api, manifest, runtime: "nest", name: "wire", cookies });
const w = compareWire([wire, { ...wire, runtime: "databricks" }]);
assert.equal(w.nest.effort, "medium");
assert.equal(w.nest.parallelOff, true);
assert.equal(w.nest.reasoningReplayed, true, "encrypted reasoning replayed on step 2");
assert.equal(w.diff.sameTools, true);

// 4. The ledger refuses past the cap and settles at usage.
const ledger = join(out, "ledger.json");
reserve(ledger, "t1", "test", 19.5);
settle(ledger, "t1", { inputTokens: 1000, outputTokens: 100 });
assert.throws(() => reserve(ledger, "t2", "test", 20), /Spend cap/);

console.log(
  `selftest passed; gateway saw ${gatewayLog().length} requests in the last probe; scratch ${out}`,
);
server.close();
gateway.close();
