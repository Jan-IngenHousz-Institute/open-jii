import { createServer } from "node:http";
import type { ServerResponse } from "node:http";
import { setTimeout as wait } from "node:timers/promises";

import { zExperimentIdPathParam } from "@repo/api/domains/experiment/experiment.schema";
import { zRowRevision } from "@repo/api/shared/revision";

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

interface ToolCall {
  name: string;
  input: object;
}

/** Asks for the researcher's experiments before anything else is said. */
const LOOKUP: ToolCall = { name: "list_experiments", input: {} };

/** Reads the experiment that is open, gives it the new name, and says so. */
function renaming(newName: string, page: string, outputs: string[]): ToolCall | string {
  const { path } = JSON.parse(page.slice(page.indexOf("{"))) as { path: string };
  const { id } = zExperimentIdPathParam.parse({ id: path.split("/").at(-1) });
  const call = (name: string, input: object) => ({
    name: "call_operation",
    input: { name, input },
  });
  if (outputs.length === 0) return call("experiments.getExperiment", { id });
  if (outputs.length > 1) return "The card shows the new name.";
  const { result } = JSON.parse(outputs[0]) as { result: { revision: unknown } };
  const expectedRevision = zRowRevision.parse(result.revision);
  return call("experiments.updateExperiment", { id, expectedRevision, name: newName });
}

/** The check before a change in Auto. It finds that the newest message asks for the change. */
function checkAnswer(input: string) {
  const { chat } = JSON.parse(input) as { chat: { message?: number; researcher?: string }[] };
  const { message, researcher: words } = chat.filter((entry) => entry.message).at(-1) ?? {};
  const text = JSON.stringify({ message, words, problem: "none", sentence: "" });
  return {
    status: "completed",
    output: [{ content: [{ type: "output_text", text }] }],
    usage: USAGE,
  };
}

/** Streams a text or a tool call. */
async function streamAnswer(response: ServerResponse, said: string | ToolCall, step: number) {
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
  if (typeof said === "object") {
    const args = JSON.stringify(said.input);
    const item_id = `fc_${step}`;
    const call = {
      ...{ type: "function_call", id: item_id, call_id: `call_${step}`, name: said.name },
      ...{ arguments: args, status: "completed" },
    };
    const started = { ...call, arguments: "", status: "in_progress" };
    emit("response.output_item.added", { output_index: 0, item: started });
    emit("response.function_call_arguments.delta", { output_index: 0, item_id, delta: args });
    emit("response.function_call_arguments.done", { output_index: 0, item_id, arguments: args });
    emit("response.output_item.done", { output_index: 0, item: call });
    emit("response.completed", {
      response: { ...result, status: "completed", output: [call], usage: USAGE },
    });
    response.end();
    return;
  }
  emit("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
  emit("response.content_part.added", {
    ...position,
    part: { type: "output_text", text: "", annotations: [] },
  });
  for (const delta of said.split(/(?<=\s)/)) {
    if (response.destroyed) return;
    emit("response.output_text.delta", { ...position, delta });
    await wait(WORD_MS);
  }

  const content = [{ type: "output_text", text: said, annotations: [] }];
  const message = { ...item, status: "completed", content };
  emit("response.output_item.done", { output_index: 0, item: message });
  emit("response.completed", {
    response: { ...result, status: "completed", output: [message], usage: USAGE },
  });
  response.end();
}

interface ModelRequest {
  stream?: boolean;
  input: { role?: string; content?: string | { text: string }[]; output?: string }[];
}

const textOf = ({ content = "" }: ModelRequest["input"][number]) =>
  typeof content === "string" ? content : content.map(({ text }) => text).join("");

/** The question, and the message before it, which names the page when the question has one. */
function questionAndPage({ input }: ModelRequest) {
  const texts = input.filter(({ role }) => role === "user").map(textOf);
  return { question: texts.at(-1) ?? "", page: texts.at(-2) ?? "" };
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
      const asked = JSON.parse(Buffer.concat(chunks).toString()) as ModelRequest;
      if (!asked.stream) return json(checkAnswer(textOf(asked.input[0])));

      const { question, page } = questionAndPage(asked);
      const outputs = asked.input.flatMap(({ output }) => output ?? []);
      const newName = /Rename this experiment to (.+)/.exec(question)?.[1];
      if (newName) {
        return streamAnswer(response, renaming(newName, page, outputs), outputs.length);
      }
      const { text, isRefused } = answerTo(question);
      if (!isRefused) {
        const said = text === CITED && outputs.length === 0 ? LOOKUP : text;
        return streamAnswer(response, said, outputs.length);
      }
      response.writeHead(500);
      return response.end();
    }
    request.socket.destroy();
  })();
});

server.listen(PORT, "127.0.0.1", () => console.log(`Stand-ins listen on ${PORT}`));
