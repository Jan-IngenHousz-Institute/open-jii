import { createRequire } from "node:module";

import { grade } from "./grade.mjs";
import { candidates, SpendLimit } from "./ledger.mjs";
import { geminiReplay } from "./replay.mjs";
import { definitions, system, lookup, validated, MAX_TOOLS, prepareStep } from "./world.mjs";

const sdk = createRequire(new URL("../../../../.claude/smoke/package.json", import.meta.url));
const { streamText, tool, jsonSchema, stepCountIs } = sdk("ai");
const { createOpenAI } = sdk("@ai-sdk/openai");
const { createAnthropic } = sdk("@ai-sdk/anthropic");

// The transport supplies authentication. No real host or credential enters the test or evidence.
export async function runTurn({
  name,
  task: t,
  stage,
  ledger,
  send,
  pace = async () => {},
  mode = {},
}) {
  const host = "https://sandbox.invalid";
  const apiKey = "offline";
  const tag = (mode.tag ?? "eval50-1214-") + stage;
  const maxTools = mode.maxTools ?? MAX_TOOLS;
  const maxRequests = maxTools + 1;
  const stepBase = (mode.turn ?? 0) * maxRequests;
  const limit = stage === "probe" ? 128 : ledger.outputLimit(t.id);
  if (!(mode.stages ?? ["probe", "r1", "r2", "r3", "r4"]).includes(stage))
    throw Error("wrong stage");
  if (!candidates["databricks-" + name]) throw Error("unknown service");

  const model = "system.ai." + name;
  const { id, prompt, category } = t;
  const calls = [],
    emitted = [],
    requests = [],
    steps = [];
  const claude = name.startsWith("claude");
  const chat = /^(amazon|grok)/.test(name);
  const responses = !chat && !claude;
  const gemini = name.startsWith("gemini");
  const replay = geminiReplay();
  const effort = /^(glm|kimi|deepseek)/.test(name)
    ? "high"
    : /^(grok|gemini-4-hydrogen)/.test(name)
      ? undefined
      : "medium";
  const encrypted = [];
  let exhausted = false,
    spendStop = false;
  const path = claude
    ? "/ai-gateway/anthropic/v1/messages"
    : chat
      ? "/ai-gateway/mlflow/v1/chat/completions"
      : "/ai-gateway/mlflow/v1/responses";
  const settings = {
    headers: {
      "Databricks-Ai-Gateway-Request-Tags": JSON.stringify({
        run: tag,
        model,
        task: id,
        turn: mode.turn === undefined ? undefined : String(mode.turn),
      }),
    },
    fetch: async (u, o) => {
      const b = JSON.parse(o.body);
      const j = requests.length;
      if (
        u !== host + path ||
        b.model !== model ||
        b.stream !== true ||
        (j < maxTools && b.tools?.length !== 8)
      )
        throw Error("wrong route");
      const wire = {
        path,
        effort: claude
          ? b.output_config?.effort
          : responses
            ? b.reasoning?.effort
            : b.reasoning_effort,
        parallel: claude ? !b.tool_choice?.disable_parallel_tool_use : b.parallel_tool_calls,
      };
      if (responses) {
        if (b.store !== false || b.previous_response_id != null)
          throw Error("wrong Responses state");
        delete b.store;
        wire.storePresent = "store" in b;
        wire.include = b.include;
        if (gemini) {
          b.input = replay.restore(b.input);
          wire.signatures = b.input.filter(
            (t) => t.type === "function_call" && t.encrypted_content,
          ).length;
        }
        const carried = b.input
          .filter((t) => t.type === "reasoning" && t.encrypted_content)
          .map((t) => t.encrypted_content);
        wire.carried = carried.length;
        if (carried.length !== encrypted.length || carried.some((e, k) => e !== encrypted[k]))
          throw Error("encrypted item mismatch");
      }
      if (chat) {
        delete b.store;
        if (b.max_completion_tokens) {
          b.max_tokens = b.max_completion_tokens;
          delete b.max_completion_tokens;
        }
        if (effort) b.reasoning_effort = effort;
        wire.effort = b.reasoning_effort;
      }
      const requestedMax = claude || chat ? b.max_tokens : b.max_output_tokens;
      wire.maxOutputTokens = requestedMax;
      if (requestedMax !== limit) throw Error("output cap mismatch");
      if (wire.effort !== effort || (j < maxTools && wire.parallel !== false))
        throw Error("wire options");
      if (j === maxTools) {
        delete b.tools;
        delete b.tool_choice;
        delete b.parallel_tool_calls;
        wire.parallel = null;
        wire.textOnly = true;
      }
      o = { ...o, body: JSON.stringify(b) };

      const input = Buffer.byteLength(o.body);
      if (j >= maxRequests) {
        exhausted = true;
        throw Error("step limit");
      }
      await pace(name);
      let reservation;
      try {
        reservation = ledger.reserve(stage, name, id, stepBase + j, input, limit);
      } catch (e) {
        spendStop = e instanceof SpendLimit;
        throw e;
      }
      const request = { input, output: 0, wire, reservation };
      requests.push(request);
      const res = await send(path, { ...o, redirect: "error" });
      request.status = res.status;
      if (!res.ok) return res;
      let lines = "";
      const decode = new TextDecoder();
      if (responses) wire.returned = 0;
      return new Response(
        res.body.pipeThrough(
          new TransformStream({
            transform(chunk, c) {
              request.output += chunk.length;
              if (responses) {
                lines += decode.decode(chunk, { stream: true });
                const frames = lines.split("\n");
                lines = frames.pop();
                for (const frame of frames)
                  if (/^data:\s*\{/.test(frame)) {
                    const data = JSON.parse(frame.slice(5));
                    if (gemini) replay.observeEvent(data);
                    if (data.type === "response.completed")
                      for (const item of data.response.output ?? [])
                        if (item.type === "reasoning" && item.encrypted_content) {
                          encrypted.push(item.encrypted_content);
                          wire.returned++;
                        }
                  }
              }
              c.enqueue(chunk);
            },
          }),
        ),
        { status: res.status, headers: res.headers },
      );
    },
  };
  const client = claude
    ? createAnthropic({
        ...settings,
        baseURL: host + "/ai-gateway/anthropic/v1",
        authToken: apiKey,
      })
    : createOpenAI({ ...settings, baseURL: host + "/ai-gateway/mlflow/v1", apiKey });
  const providerOptions = claude
    ? { anthropic: { disableParallelToolUse: true, effort, thinking: { type: "adaptive" } } }
    : {
        openai: {
          forceReasoning: !!effort,
          reasoningEffort: effort,
          store: false,
          strictJsonSchema: false,
          parallelToolCalls: false,
        },
      };
  const tools = Object.fromEntries(
    definitions.map(({ name, description, inputSchema }) => [
      name,
      tool({
        description,
        inputSchema: jsonSchema(inputSchema),
        execute: async (input) => {
          if (calls.length >= maxTools) {
            exhausted = true;
            return { error: "Too many tool calls" };
          }
          calls.push([name, validated(name, input) ?? input]);
          return mode.lookup ? mode.lookup(name, input) : lookup(t, name, input);
        },
      }),
    ]),
  );
  const start = performance.now();
  let first = null,
    error,
    answer = "",
    chunks = 0,
    last = null;
  const elapsed = () => Math.round(performance.now() - start);
  try {
    const result = streamText({
      model: claude ? client.messages(model) : chat ? client.chat(model) : client.responses(model),
      providerOptions,
      system,
      messages: [...(t.history ?? []), { role: "user", content: prompt }],
      tools,
      maxRetries: 0,
      streamRetries: 0,
      toolCallConcurrency: 1,
      maxOutputTokens: limit,
      prepareStep: (step) => prepareStep(step, maxTools),
      stopWhen: [stepCountIs(stage === "probe" ? 1 : maxRequests), () => exhausted],
      abortSignal: AbortSignal.timeout(maxTools > 10 ? 360000 : 115000),
      onError: (e) => {
        error = e.error;
      },
      onStepFinish: (s) => {
        const j = steps.length,
          r = requests[j],
          a = s.usage.inputTokens,
          b = s.usage.outputTokens;
        if (!Number.isFinite(a) || !Number.isFinite(b)) throw Error("no usage");
        r.cached = s.usage.inputTokenDetails?.cacheReadTokens ?? null;
        steps.push([a, b, s.finishReason]);
        try {
          r.microUSD = ledger.settle(r.reservation, a, b, r.input, r.output);
        } catch (e) {
          spendStop = e instanceof SpendLimit;
          throw e;
        }
        answer = s.text;
      },
    });
    for await (const event of result.fullStream) {
      if (event.type === "tool-call")
        emitted.push([event.toolName, event.input, event.invalid === true]);
      if (event.type === "error") throw event.error;
      if (event.type === "text-delta" && event.text) {
        first ??= elapsed();
        last = elapsed();
        chunks++;
      }
    }
  } catch (e) {
    error = e;
  }
  if (spendStop) throw new SpendLimit("Spend guard stopped the run");
  const row = {
    model: name,
    id,
    category,
    maxOutputTokens: limit,
    emitted,
    calls,
    steps,
    requests,
    first,
    last,
    chunks,
    elapsed: elapsed(),
    answer,
    exhausted,
  };
  if (error || requests.length !== steps.length) row.adapterError = error?.name ?? "missing step";
  const outcome =
    id === "probe"
      ? { reason: row.adapterError ? "adapter" : "probe" }
      : (mode.grade ?? grade)(t, row);
  return { ...row, grade: outcome };
}

// Both the local sandbox command and the stub transport use this scheduler.
export async function runBatch({
  names,
  stage,
  ledger,
  send,
  pace,
  pending,
  record,
  onPlan,
  execute = runTurn,
}) {
  if (["r2", "r3", "r4"].includes(stage)) {
    const plan = ledger.planRepeats(names);
    onPlan?.(plan);
    if (plan.some((p) => !p.runs)) throw new SpendLimit("Reduce the repeat set before dispatch");
  }
  async function runModel(name) {
    const todo = [...pending(name)];
    let stopped = false;
    async function next() {
      const task = todo.shift();
      if (!task || stopped) return false;
      // A pending task with a charge may already have reached the provider before a crash.
      const prior = ledger.started(stage, name, task.id);
      const row = prior.requests
        ? {
            model: name,
            id: task.id,
            category: task.category,
            grade: { id: task.id, pass: false, reason: "interrupted" },
            prior,
            requests: [],
            steps: [],
            calls: [],
            emitted: [],
            answer: "",
            elapsed: null,
          }
        : await execute({ name, task, stage, ledger, send, pace });
      await record(row);
      ledger.finish(stage, name, task.id, row.grade.reason);
      if (["adapter", "throttled"].includes(row.grade.reason)) stopped = true;
      return !stopped;
    }
    async function worker() {
      while (!stopped && todo.length) await next();
    }
    if (await next()) await Promise.all(Array.from({ length: 3 }, worker));
  }
  for (let i = 0; i < names.length; i += 6) await Promise.all(names.slice(i, i + 6).map(runModel));
}
