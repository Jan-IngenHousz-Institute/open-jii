import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { setTimeout as wait } from "node:timers/promises";

/**
 * Plays the two services Ask openJII needs and a local stack lacks, so the real backend and web app
 * run unchanged: PostHog, which switches it on, and the model behind the AI gateway. The question
 * chooses the answer. Any other request finds nobody here, as with the example environment.
 */
const PORT = Number(process.env.E2E_STAND_INS_PORT ?? 3050);
const WORD_MS = 25;

const FLAGS = {
  "research-assistant": undefined,
  "assistant-answers": { model: "gpt-6-1-terra", effort: "medium", dailyQuestions: 40 },
};

const ANSWER = `Line B keeps the **highest** Phi2 at strong light.

| Line | 300 | 1,000 |
| --- | ---: | ---: |
| Wild type | 0.57 | 0.33 |
| Line B | 0.60 | 0.41 |

- Each mean rests on 12 readings from one day.
- Your experiments are in [the list](/platform/experiments).

![a leaf](https://elsewhere.example/leaf.png) <script src="https://elsewhere.example/x.js"></script> [a paper](https://elsewhere.example/paper)

Treat it as a first sign.`;

/** The page is source 1, and the first experiment that was looked up comes next. */
const CITED = "This page measures light response【1】. You also have another experiment【2】.";

function answerTo(question: string): { text: string; isRefused: boolean } {
  if (question.includes("fault")) return { text: "", isRefused: true };
  if (question.includes("long")) {
    const lines = Array.from({ length: 200 }, (_, index) => `Line ${index + 1} of a long answer.`);
    return { text: lines.join("\n\n"), isRefused: false };
  }
  if (question.includes("look up")) return { text: CITED, isRefused: false };
  return { text: ANSWER, isRefused: false };
}

const USAGE = {
  input_tokens: 120,
  output_tokens: 30,
  total_tokens: 150,
  input_tokens_details: { cached_tokens: 0 },
  output_tokens_details: { reasoning_tokens: 0 },
};

/** Asks for the researcher's experiments before anything else is said. */
const LOOKUP = {
  type: "function_call",
  id: "fc_1",
  call_id: "call_1",
  name: "list_experiments",
  arguments: "{}",
  status: "completed",
};

/** Streams the text, or the lookup when there is no text yet. */
async function streamAnswer(response: ServerResponse, text: string | null) {
  let sequence = 0;
  const emit = (type: string, body: object) =>
    response.write(
      `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...body })}\n\n`,
    );
  const result = {
    id: "resp_1",
    object: "response",
    created_at: 1,
    status: "in_progress",
    output: [],
    model: "system.ai.gpt-6-1-terra",
    error: null,
    incomplete_details: null,
  };
  const item = { type: "message", role: "assistant", id: "msg_1", status: "in_progress" };
  const position = { output_index: 0, item_id: "msg_1", content_index: 0 };

  response.writeHead(200, { "content-type": "text/event-stream" });
  emit("response.created", { response: result });
  if (text === null) {
    const started = { ...LOOKUP, arguments: "", status: "in_progress" };
    emit("response.output_item.added", { output_index: 0, item: started });
    const { id: item_id, arguments: args } = LOOKUP;
    emit("response.function_call_arguments.delta", { output_index: 0, item_id, delta: args });
    emit("response.function_call_arguments.done", { output_index: 0, item_id, arguments: args });
    emit("response.output_item.done", { output_index: 0, item: LOOKUP });
    emit("response.completed", {
      response: { ...result, status: "completed", output: [LOOKUP], usage: USAGE },
    });
    response.end();
    return;
  }
  emit("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
  emit("response.content_part.added", {
    ...position,
    part: { type: "output_text", text: "", annotations: [] },
  });
  for (const delta of text.split(/(?<=\s)/)) {
    if (response.destroyed) return;
    emit("response.output_text.delta", { ...position, delta });
    await wait(WORD_MS);
  }

  const content = [{ type: "output_text", text, annotations: [] }];
  const message = { ...item, status: "completed", content };
  emit("response.output_item.done", { output_index: 0, item: message });
  emit("response.completed", {
    response: { ...result, status: "completed", output: [message], usage: USAGE },
  });
  response.end();
}

/** The last thing the researcher wrote, wherever the request keeps it. */
function lastQuestion(body: string): string {
  const { input } = JSON.parse(body) as { input: { role?: string; content?: unknown }[] };
  const asked = input.filter(({ role }) => role === "user");
  return JSON.stringify(asked.at(-1)?.content ?? "");
}

const server = createServer((request, response) => {
  void (async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
    const { pathname } = new URL(request.url ?? "/", "http://stand-in");
    const json = (body: object) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };

    if (pathname.startsWith("/flags")) {
      const flags = Object.entries(FLAGS).map(([key, payload]) => [
        key,
        {
          key,
          enabled: true,
          variant: null,
          reason: { code: "stand_in" },
          metadata: { id: 1, version: 1, payload: payload && JSON.stringify(payload) },
        },
      ]);
      return json({
        errorsWhileComputingFlags: false,
        flags: Object.fromEntries(flags) as object,
      });
    }
    if (pathname.startsWith("/batch")) return json({ status: 1 });
    if (pathname === "/oidc/v1/token") {
      return json({ access_token: "stand-in", token_type: "Bearer", expires_in: 3600 });
    }
    if (pathname === "/ai-gateway/mlflow/v1/responses") {
      const body = Buffer.concat(chunks).toString();
      const { text, isRefused } = answerTo(lastQuestion(body));
      const hasLookedUp = body.includes('"function_call_output"');
      if (!isRefused) return streamAnswer(response, text === CITED && !hasLookedUp ? null : text);
      response.writeHead(500);
      return response.end();
    }
    request.socket.destroy();
  })();
});

server.listen(PORT, "127.0.0.1", () => console.log(`Stand-ins listen on ${PORT}`));
