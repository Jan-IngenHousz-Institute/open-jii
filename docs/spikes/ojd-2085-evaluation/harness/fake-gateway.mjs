// Scripted loopback stand-in for Unity Gateway; never forwards, never records Authorization. See harness/README.md.
import { createHash } from "node:crypto";
import { createServer } from "node:http";

let script = { actions: [{ text: "OK" }] };
let log = [];
let counter = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const canonical = (v) =>
  Array.isArray(v)
    ? v.map(canonical)
    : v && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical(v[k])]),
        )
      : v;

export function setScript(next) {
  script = next;
  log = [];
}
export const gatewayLog = () => log;

function shape(path, body) {
  const responses = /\/responses$/.test(path);
  const tools = (body.tools ?? []).map((t) => t.function ?? t);
  const input = responses ? (body.input ?? []) : (body.messages ?? []);
  const step = responses
    ? input.filter((i) => i.type === "function_call_output").length
    : input.filter((m) => m.role === "tool").length;
  const replayed = responses
    ? input
        .filter((i) => i.type === "reasoning" && i.encrypted_content)
        .map((i) => i.encrypted_content)
    : [];
  return {
    api: responses ? "responses" : "chat",
    step,
    model: body.model ?? null,
    effort: body.reasoning?.effort ?? body.reasoning_effort ?? null,
    include: body.include ?? null,
    stream: !!body.stream,
    store: body.store ?? null,
    parallel: body.parallel_tool_calls ?? null,
    maxOutput: body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens ?? null,
    temperature: body.temperature ?? null,
    tools: tools.map((t) => t.name).sort(),
    toolSchemas: Object.fromEntries(
      tools.map((t) => [
        t.name,
        createHash("sha256")
          .update(JSON.stringify(canonical(t.parameters ?? {})))
          .digest("hex")
          .slice(0, 16),
      ]),
    ),
    toolDefs: tools.map((t) => ({
      name: t.name,
      description: t.description ?? null,
      parameters: canonical(t.parameters ?? {}),
      strict: t.strict ?? null,
    })),
    toolChoice: body.tool_choice ?? null,
    replayedReasoning: replayed,
    hasSystem: responses
      ? !!body.instructions || input.some((i) => i.role === "system" || i.role === "developer")
      : input.some((m) => m.role === "system" || m.role === "developer"),
    inputItems: input.length,
    bytes: Buffer.byteLength(JSON.stringify(body)),
  };
}

function usageFor(entry, outText) {
  const input = Math.ceil(entry.bytes / 4);
  const output = Math.max(1, Math.ceil(outText.length / 4));
  return { input, output };
}

function sse(res, event, data) {
  res.write(`${event ? `event: ${event}\n` : ""}data: ${JSON.stringify(data)}\n\n`);
}

async function answerResponses(req, res, entry, action) {
  const id = `resp_${++counter}`;
  const created_at = Math.floor(Date.now() / 1000);
  const output = [];
  if (action.reasoning)
    output.push({
      type: "reasoning",
      id: `rs_${counter}`,
      summary: [],
      encrypted_content: `enc-${counter}`,
    });
  let text = "";
  if (action.tool) {
    output.push({
      type: "function_call",
      id: `fc_${counter}`,
      call_id: `call_${counter}`,
      name: action.tool,
      arguments: JSON.stringify(action.args ?? {}),
      status: "completed",
    });
  } else {
    text = action.text ?? "OK";
  }
  const u = usageFor(entry, text + JSON.stringify(output));
  const usage = {
    input_tokens: u.input,
    output_tokens: u.output,
    total_tokens: u.input + u.output,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens_details: { reasoning_tokens: 0 },
  };
  const msgId = `msg_${counter}`;
  const message = {
    type: "message",
    id: msgId,
    role: "assistant",
    status: "completed",
    content: [{ type: "output_text", text, annotations: [] }],
  };
  const base = {
    id,
    object: "response",
    created_at,
    model: entry.model,
    status: "in_progress",
    output: [],
  };

  if (!entry.stream) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        ...base,
        status: "completed",
        output: action.tool ? output : [...output, message],
        usage,
      }),
    );
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  let seq = 0;
  const ev = (type, data) => sse(res, type, { type, sequence_number: seq++, ...data });
  ev("response.created", { response: base });
  let index = 0;
  for (const item of output) {
    if (item.type === "function_call") {
      ev("response.output_item.added", {
        output_index: index,
        item: { ...item, arguments: "", status: "in_progress" },
      });
      ev("response.function_call_arguments.delta", {
        item_id: item.id,
        output_index: index,
        delta: item.arguments,
      });
      ev("response.function_call_arguments.done", {
        item_id: item.id,
        output_index: index,
        arguments: item.arguments,
      });
    } else {
      ev("response.output_item.added", { output_index: index, item });
    }
    ev("response.output_item.done", { output_index: index, item });
    index++;
  }
  if (!action.tool) {
    ev("response.output_item.added", {
      output_index: index,
      item: { ...message, status: "in_progress", content: [] },
    });
    ev("response.content_part.added", {
      item_id: msgId,
      output_index: index,
      content_index: 0,
      part: { type: "output_text", text: "", annotations: [] },
    });
    const n = Math.max(1, action.chunks ?? 1);
    const size = Math.ceil(text.length / n);
    for (let i = 0; i < text.length; i += size) {
      if (res.destroyed) return;
      ev("response.output_text.delta", {
        item_id: msgId,
        output_index: index,
        content_index: 0,
        delta: text.slice(i, i + size),
      });
      if (action.delayMs && i + size < text.length) await sleep(action.delayMs);
    }
    ev("response.output_text.done", {
      item_id: msgId,
      output_index: index,
      content_index: 0,
      text,
    });
    ev("response.content_part.done", {
      item_id: msgId,
      output_index: index,
      content_index: 0,
      part: message.content[0],
    });
    ev("response.output_item.done", { output_index: index, item: message });
    output.push(message);
  }
  ev("response.completed", { response: { ...base, status: "completed", output, usage } });
  res.end();
}

async function answerChat(req, res, entry, action) {
  const id = `chatcmpl_${++counter}`;
  const created = Math.floor(Date.now() / 1000);
  const text = action.tool ? "" : (action.text ?? "OK");
  const call = action.tool
    ? {
        id: `call_${counter}`,
        type: "function",
        function: { name: action.tool, arguments: JSON.stringify(action.args ?? {}) },
      }
    : null;
  const u = usageFor(entry, text + JSON.stringify(call ?? ""));
  const usage = {
    prompt_tokens: u.input,
    completion_tokens: u.output,
    total_tokens: u.input + u.output,
  };
  const finish = call ? "tool_calls" : "stop";
  if (!entry.stream) {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        id,
        object: "chat.completion",
        created,
        model: entry.model,
        choices: [
          {
            index: 0,
            message: {
              role: "assistant",
              content: call ? null : text,
              ...(call ? { tool_calls: [call] } : {}),
            },
            finish_reason: finish,
          },
        ],
        usage,
      }),
    );
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
  const chunk = (delta, finish_reason = null) =>
    sse(res, null, {
      id,
      object: "chat.completion.chunk",
      created,
      model: entry.model,
      choices: [{ index: 0, delta, finish_reason }],
    });
  chunk({ role: "assistant", content: "" });
  if (call) chunk({ tool_calls: [{ index: 0, ...call }] });
  else {
    const n = Math.max(1, action.chunks ?? 1);
    const size = Math.ceil(text.length / n);
    for (let i = 0; i < text.length; i += size) {
      if (res.destroyed) return;
      chunk({ content: text.slice(i, i + size) });
      if (action.delayMs && i + size < text.length) await sleep(action.delayMs);
    }
  }
  chunk({}, finish);
  sse(res, null, {
    id,
    object: "chat.completion.chunk",
    created,
    model: entry.model,
    choices: [],
    usage,
  });
  res.write("data: [DONE]\n\n");
  res.end();
}

export function startFakeGateway(port = 0) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://loopback");
    let raw = "";
    for await (const c of req) raw += c;
    if (url.pathname === "/__script" && req.method === "POST") {
      script = JSON.parse(raw);
      log = [];
      res.writeHead(204).end();
      return;
    }
    if (url.pathname === "/__log") {
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(log));
      return;
    }
    if (req.method !== "POST" || !/\/(responses|chat\/completions)$/.test(url.pathname)) {
      res
        .writeHead(404, { "content-type": "application/json" })
        .end(JSON.stringify({ error: { message: "not found" } }));
      return;
    }
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      res.writeHead(400).end();
      return;
    }
    const entry = {
      i: log.length,
      at: Date.now(),
      path: url.pathname,
      ...shape(url.pathname, body),
      closedEarlyAt: null,
      ended: false,
    };
    log.push(entry);
    res.on("close", () => {
      if (!res.writableFinished) entry.closedEarlyAt = Date.now();
    });
    res.on("finish", () => (entry.ended = true));
    const actions = script.actions ?? [];
    const action = actions[Math.min(entry.step, actions.length - 1)] ?? { text: "OK" };
    entry.action = action.hang
      ? "hang"
      : action.status
        ? `status ${action.status}`
        : action.tool
          ? `tool ${action.tool}`
          : "text";
    if (action.delayMs && (action.status || action.tool || action.hang))
      await sleep(action.delayMs);
    if (action.hang) return;
    if (action.status) {
      res.writeHead(action.status, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          error: {
            message: "Injected upstream failure",
            type: "server_error",
            code: String(action.status),
          },
        }),
      );
      return;
    }
    if (entry.api === "responses") await answerResponses(req, res, entry, action);
    else await answerChat(req, res, entry, action);
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const i = process.argv.indexOf("--port");
  const server = await startFakeGateway(i > 0 ? Number(process.argv[i + 1]) : 4810);
  console.log(`fake gateway on 127.0.0.1:${server.address().port}`);
}
