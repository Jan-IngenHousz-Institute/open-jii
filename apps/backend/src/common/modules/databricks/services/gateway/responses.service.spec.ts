import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";

import { AnswerModelError } from "../../../../../assistant/core/ports/answer-model.port";
import type {
  AnswerRequest,
  DecisionRequest,
} from "../../../../../assistant/core/ports/answer-model.port";
import { TestHarness } from "../../../../../test/test-harness";
import { AppError, failure, success } from "../../../../utils/fp-utils";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksConfigService } from "../config/config.service";
import { DatabricksResponsesService } from "./responses.service";

const QUESTION = "What is a synthetic leaf?";
const PROVIDER_TEXT = "The provider repeats: synthetic leaf";

interface Received {
  url: string | undefined;
  headers: IncomingMessage["headers"];
  body: Record<string, unknown>;
}

describe("DatabricksResponsesService", () => {
  const app = TestHarness.App;
  const lines: string[] = [];
  const received: Received[] = [];
  let respond: (response: ServerResponse) => unknown;
  let host: string;
  const gateway = createServer((request, response) => {
    void (async () => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));
      received.push({
        url: request.url,
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks).toString()) as Record<string, unknown>,
      });
      await respond(response);
    })();
  });

  beforeAll(async () => {
    await app.setup({ logTo: { write: (line) => void lines.push(line) } });
    await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
    const address = gateway.address();
    if (!address || typeof address === "string") throw new Error("The gateway did not listen");
    host = `http://127.0.0.1:${address.port}`;
  });
  beforeEach(async () => {
    await app.beforeEach();
    lines.length = 0;
    received.length = 0;
    vi.spyOn(app.module.get(DatabricksConfigService), "getHost").mockReturnValue(host);
    vi.spyOn(app.module.get(DatabricksAuthService), "getAccessToken")
      .mockResolvedValueOnce(success("first-token"))
      .mockResolvedValue(success("second-token"));
  });
  afterEach(() => app.afterEach());
  afterAll(async () => {
    gateway.closeAllConnections();
    await new Promise((resolve) => gateway.close(resolve));
    await app.teardown();
  });

  const request = (changes: Partial<AnswerRequest> = {}): AnswerRequest => ({
    turnId: "0b0e7a52-6f0b-4b53-9c0c-0d8c5d1f6a11",
    userId: "3f0f9f0e-54a5-4b8c-8b8e-9d2f3a1c7b22",
    organizationId: "7a1d2c3b-1111-4222-8333-444455556666",
    model: "gpt-6-1-terra",
    effort: "medium",
    messages: [
      { role: "system", content: "Answer briefly." },
      { role: "user", content: "Earlier?" },
      { role: "assistant", content: "Earlier answer." },
      { role: "user", content: QUESTION },
    ],
    tools: [],
    maxCalls: 12,
    signal: new AbortController().signal,
    confirmSend: () => Promise.resolve(true),
    onUsage: () => undefined,
    ...changes,
  });

  const answer = (changes?: Partial<AnswerRequest>) =>
    app.module.get(DatabricksResponsesService).answer(request(changes));

  async function collect(chunks: AsyncIterable<string>) {
    const collected: string[] = [];
    for await (const chunk of chunks) collected.push(chunk);
    return collected;
  }

  it("sends exactly this request and streams the text and the usage back", async () => {
    respond = (response) => {
      const stream = openStream(response);
      stream.text("A leaf ");
      stream.text("made up.");
      stream.finish("response.completed", { status: "completed" });
    };

    const onUsage = vi.fn();
    expect(await collect(answer({ onUsage }))).toEqual(["A leaf ", "made up."]);
    expect(onUsage.mock.calls).toEqual([
      [{ inputTokens: 120, cachedInputTokens: 100, outputTokens: 30 }],
    ]);

    expect(received).toHaveLength(1);
    const [{ url, headers, body }] = received;
    expect(url).toBe("/ai-gateway/mlflow/v1/responses");
    expect(body).toEqual({
      model: "system.ai.gpt-6-1-terra",
      stream: true,
      instructions: "Answer briefly.",
      input: [
        { type: "message", role: "user", content: [{ type: "input_text", text: "Earlier?" }] },
        { type: "message", role: "assistant", content: "Earlier answer." },
        { type: "message", role: "user", content: [{ type: "input_text", text: QUESTION }] },
      ],
      reasoning: { effort: "medium" },
      include: ["reasoning.encrypted_content"],
      max_output_tokens: 8192,
      parallel_tool_calls: false,
    });
    expect(headers.authorization).toBe("Bearer first-token");
    expect(JSON.parse(String(headers["databricks-ai-gateway-request-tags"]))).toEqual({
      turn_id: request().turnId,
      user_id: request().userId,
      organization_id: request().organizationId,
    });
    expect(Object.keys(headers).filter((name) => name.startsWith("x-stainless"))).toEqual([]);

    await collect(answer({ organizationId: null }));
    expect(received[1].headers.authorization).toBe("Bearer second-token");
    expect(JSON.parse(String(received[1].headers["databricks-ai-gateway-request-tags"]))).toEqual({
      turn_id: request().turnId,
      user_id: request().userId,
    });
  });

  describe("with tools", () => {
    const inputSchema = {
      type: "object",
      properties: { value: { anyOf: [{ type: "string" }, { type: "number" }] } },
    };
    const tool = (run: AnswerRequest["tools"][number]["run"]) => ({
      ...{ name: "look_up", description: "Looks up a leaf.", inputSchema, run },
    });

    it("runs one tool at a time, between the count of one call and the yes to the next", async () => {
      const order: string[] = [];
      respond = (response) => {
        const stream = openStream(response);
        if (received.length === 1) stream.callTools(['{"value":null}', '{"value":2}']);
        else stream.text("Found.");
        stream.finish("response.completed", { status: "completed" });
      };
      const run = async (input: unknown) => {
        order.push(`start ${JSON.stringify(input)}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push("done");
        return `{"leaf":"synthetic"}`;
      };
      const pieces = await collect(
        answer({
          tools: [tool(run)],
          confirmSend: (characters) => {
            order.push(characters > 100 ? "send" : "too short");
            return Promise.resolve(true);
          },
          onUsage: ({ inputTokens }) => order.push(`used ${inputTokens}`),
        }),
      );

      expect(pieces).toEqual(["Found."]);
      expect(order).toEqual([
        ...["send", "used 120", `start {"value":null}`, "done", `start {"value":2}`, "done"],
        ...["send", "used 120"],
      ]);
      const [asked, again] = received.map(({ body }) => body);
      expect(asked.tools).toEqual([
        {
          ...{ type: "function", name: "look_up", description: "Looks up a leaf." },
          ...{ parameters: inputSchema, strict: false },
        },
      ]);
      expect(asked).not.toHaveProperty("tool_choice");
      expect(again.tools).toEqual(asked.tools);
      expect(JSON.stringify(again.input)).toContain(JSON.stringify(`{"leaf":"synthetic"}`));
    });

    it.each([12, 11])(
      "makes the last of %i calls without tools, so there is an answer",
      async (maxCalls) => {
        respond = (response) => {
          const stream = openStream(response);
          if (received.length < maxCalls) stream.callTools(["{}"]);
          else stream.text("That is all I found.");
          stream.finish("response.completed", { status: "completed" });
        };
        const run = vi.fn(() => Promise.resolve("{}"));
        expect(await collect(answer({ tools: [tool(run)], maxCalls }))).toEqual([
          "That is all I found.",
        ]);
        expect(run).toHaveBeenCalledTimes(maxCalls - 1);
        expect(received.map(({ body }) => body.tool_choice)).toEqual([
          ...Array<undefined>(maxCalls - 1).fill(undefined),
          "none",
        ]);
      },
    );
  });

  it.each([
    { status: 400, reason: "provider_refused" },
    { status: 401, reason: "provider_error" },
    { status: 403, reason: "provider_error" },
    { status: 408, reason: "provider_error" },
    { status: 413, reason: "provider_refused" },
    { status: 422, reason: "provider_refused" },
    { status: 429, reason: "provider_error" },
    { status: 500, reason: "provider_error" },
  ])("reports $status as $reason, once and without the provider's words", async (failed) => {
    respond = (response) =>
      response
        .writeHead(failed.status, { "content-type": "application/json" })
        .end(JSON.stringify({ error: { message: PROVIDER_TEXT, code: "bad" } }));
    const forgotten = vi.spyOn(app.module.get(DatabricksAuthService), "clearTokenCache");
    await expectFailure(failed.reason, { status: failed.status });
    expect(forgotten).toHaveBeenCalledTimes(failed.status === 401 ? 1 : 0);
  });

  it.each([
    {
      title: "a failure while it streams",
      reason: "provider_error",
      end: (stream: Stream) =>
        stream.finish("response.failed", {
          status: "failed",
          error: { code: "server_error", message: PROVIDER_TEXT },
        }),
    },
    {
      title: "a refusal by the content filter",
      reason: "provider_refused",
      end: (stream: Stream) =>
        stream.finish("response.incomplete", {
          status: "incomplete",
          incomplete_details: { reason: "content_filter" },
        }),
    },
    {
      title: "an answer cut at its token limit",
      reason: "answer_too_long",
      end: (stream: Stream) =>
        stream.finish("response.incomplete", {
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
        }),
    },
    {
      title: "a stream that just stops",
      reason: "provider_error",
      end: (stream: Stream) => stream.drop(),
    },
  ])("reports $title as $reason", async ({ reason, end }) => {
    respond = (response) => {
      const stream = openStream(response);
      stream.text(PROVIDER_TEXT);
      end(stream);
    };
    await expectFailure(reason, { status: 200 });
  });

  it("gives up on a gateway that says nothing, but not on a slow answer", async () => {
    const real = globalThis.setTimeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms?: number) =>
      real(
        run,
        ms === DatabricksResponsesService.HEADERS_TIMEOUT_MS ? 100 : ms,
      )) as typeof setTimeout);
    respond = () => undefined;
    await expectFailure("provider_error", { status: null });

    respond = async (response) => {
      const stream = openStream(response);
      stream.text("Slow ");
      await new Promise((resolve) => real(resolve, 250));
      stream.text("but there.");
      stream.finish("response.completed", { status: "completed" });
    };
    expect(await collect(answer())).toEqual(["Slow ", "but there."]);
  });

  it("sends nothing without a token", async () => {
    vi.spyOn(app.module.get(DatabricksAuthService), "getAccessToken")
      .mockReset()
      .mockResolvedValue(failure(AppError.internal("Could not sign in to the warehouse")));
    await expectFailure("provider_error", { requests: 0, status: null });
  });

  it("asks once more after the token has come, and sends nothing without a yes", async () => {
    const token = Promise.withResolvers<void>();
    const getAccessToken = vi
      .spyOn(app.module.get(DatabricksAuthService), "getAccessToken")
      .mockReset()
      .mockImplementation(() => token.promise.then(() => success("late-token")));
    const confirmSend = vi.fn(() => Promise.resolve(false));

    const ending = collect(answer({ confirmSend })).catch((thrown: unknown) => thrown);
    await vi.waitFor(() => expect(getAccessToken).toHaveBeenCalled());
    expect(confirmSend).not.toHaveBeenCalled();
    token.resolve();

    expect(await ending).toMatchObject({ reason: "provider_error", status: null });
    expect(confirmSend).toHaveBeenCalledTimes(1);
    expect(received).toEqual([]);
  });

  it.each(["aborted", "left"])("ends the provider's request when the answer is %s", async (how) => {
    const closed = Promise.withResolvers<void>();
    respond = (response) => {
      response.on("close", closed.resolve);
      openStream(response).text("Still going");
    };
    const abort = new AbortController();
    const chunks = answer({ signal: abort.signal });
    expect((await chunks.next()).value).toEqual("Still going");
    if (how === "aborted") abort.abort();
    await Promise.allSettled([chunks.return(undefined), closed.promise]);
    await closed.promise;
  });

  async function expectFailure(
    reason: string,
    { status, requests = 1 }: { status: number | null; requests?: number },
  ) {
    const written = [vi.spyOn(process.stdout, "write"), vi.spyOn(process.stderr, "write")];
    const consoles = (["log", "warn", "error", "info", "debug"] as const).map((method) =>
      vi.spyOn(console, method),
    );

    const error: unknown = await collect(answer()).catch((thrown: unknown) => thrown);

    expect(error).toBeInstanceOf(AnswerModelError);
    expect(error).toMatchObject({ reason, status });
    expect(received).toHaveLength(requests);
    const everything = JSON.stringify([
      lines,
      [...written, ...consoles].map((spy) => spy.mock.calls),
      Object.entries(error as object),
      String(error),
      String((error as Error).cause),
    ]);
    expect(everything).not.toContain("synthetic leaf");
    expect(everything).not.toContain("first-token");
  }

  describe("a decision", () => {
    const schema = { type: "object", properties: { isAsked: { type: "boolean" } } };
    const decide = (changes: Partial<DecisionRequest> = {}) =>
      app.module.get(DatabricksResponsesService).decide({
        ...request(),
        ...{ effort: "low", instructions: "Decide.", input: QUESTION, schema },
        ...changes,
      });
    const reply = (body: object, status = 200) => {
      respond = (response) =>
        response
          .writeHead(status, { "Content-Type": "application/json" })
          .end(JSON.stringify(body));
    };
    const usage = {
      ...{ input_tokens: 900, input_tokens_details: { cached_tokens: 100 }, output_tokens: 50 },
    };
    const said = (text: string) => ({
      ...{ status: "completed", usage },
      output: [
        { type: "reasoning", content: [{ type: "reasoning_text", text: PROVIDER_TEXT }] },
        { type: "message", content: [{ type: "output_text", text }] },
      ],
    });

    it("sends exactly this request and gives what the model said and used", async () => {
      reply(said('{"isAsked":true}'));
      const onUsage = vi.fn();
      const confirmSend = vi.fn().mockResolvedValue(true);
      expect(await decide({ onUsage, confirmSend })).toEqual({ isAsked: true });
      expect(onUsage.mock.calls).toEqual([
        [{ inputTokens: 900, cachedInputTokens: 100, outputTokens: 50 }],
      ]);
      const [{ url, headers, body }] = received;
      expect(url).toBe("/ai-gateway/mlflow/v1/responses");
      expect(body).toEqual({
        ...{ model: "system.ai.gpt-6-1-terra", instructions: "Decide." },
        input: [{ role: "user", content: QUESTION }],
        ...{ reasoning: { effort: "low" }, max_output_tokens: 1200 },
        text: { format: { type: "json_schema", name: "decision", strict: true, schema } },
      });
      expect(confirmSend.mock.calls).toEqual([[JSON.stringify(body).length]]);
      expect(JSON.parse(String(headers["databricks-ai-gateway-request-tags"]))).toEqual({
        turn_id: request().turnId,
        user_id: request().userId,
        organization_id: request().organizationId,
      });
    });

    it("sends nothing without a yes", async () => {
      await expect(decide({ confirmSend: () => Promise.resolve(false) })).rejects.toThrow(
        AnswerModelError,
      );
      expect(received).toEqual([]);
    });

    it.each([
      ["a refused request", { message: PROVIDER_TEXT }, 400],
      ["a fault", { message: PROVIDER_TEXT }, 500],
      ["an answer that is not JSON", said(PROVIDER_TEXT), 200],
      ["an answer that was cut", { ...said('{"isAsked":true}'), status: "incomplete" }, 200],
    ])("fails without the provider's words after %s", async (_, body, status) => {
      reply(body, status);
      const error = await decide().catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(AnswerModelError);
      expect(error).toMatchObject({ status });
      expect(String(error)).not.toContain(PROVIDER_TEXT);
      expect(lines.join("")).not.toContain(PROVIDER_TEXT);
    });

    it("counts what an answer used that was cut", async () => {
      reply({ ...said("{"), status: "incomplete" });
      const onUsage = vi.fn();
      await expect(decide({ onUsage })).rejects.toThrow(AnswerModelError);
      expect(onUsage).toHaveBeenCalledTimes(1);
    });

    it("ends the request when it is aborted, also between the headers and the answer", async () => {
      const closed = Promise.withResolvers<void>();
      const abort = new AbortController();
      respond = (response) => {
        response.on("close", () => closed.resolve());
        response.writeHead(200, { "Content-Type": "application/json" }).write("{");
        abort.abort();
      };
      await expect(decide({ signal: abort.signal })).rejects.toThrow(AnswerModelError);
      await closed.promise;
    });
  });
});

type Stream = ReturnType<typeof openStream>;

function openStream(response: ServerResponse) {
  let sequence = 0;
  const emit = (type: string, body: object) =>
    response.write(
      `event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: sequence++, ...body })}\n\n`,
    );
  const result = {
    id: "resp_1",
    object: "response",
    model: "system.ai.gpt-6-1-terra",
    created_at: 1,
    status: "in_progress",
    output: [] as object[],
    error: null,
    incomplete_details: null,
  };
  const item = { type: "message", role: "assistant", id: "msg_1", status: "in_progress" };
  const position = { output_index: 0, item_id: "msg_1", content_index: 0 };
  let whole = "";
  const called: object[] = [];

  response.writeHead(200, { "content-type": "text/event-stream" });
  emit("response.created", { response: result });
  emit("response.output_item.added", { output_index: 0, item: { ...item, content: [] } });
  emit("response.content_part.added", {
    ...position,
    part: { type: "output_text", text: "", annotations: [] },
  });
  return {
    text(delta: string) {
      whole += delta;
      emit("response.output_text.delta", { ...position, delta });
    },
    callTools(inputs: string[]) {
      for (const [index, input] of inputs.entries()) {
        const id = `fc_${sequence}`;
        const call = { type: "function_call", id, call_id: `call_${id}`, name: "look_up" };
        const at = { output_index: index + 1, item_id: id };
        emit("response.output_item.added", {
          output_index: index + 1,
          item: { ...call, arguments: "", status: "in_progress" },
        });
        emit("response.function_call_arguments.delta", { ...at, delta: input });
        emit("response.function_call_arguments.done", { ...at, arguments: input });
        const done = { ...call, arguments: input, status: "completed" };
        emit("response.output_item.done", { output_index: index + 1, item: done });
        called.push(done);
      }
    },
    finish(type: string, end: object) {
      const content = [{ type: "output_text", text: whole, annotations: [] }];
      const message = { ...item, status: "completed", content };
      emit("response.output_item.done", { output_index: 0, item: message });
      const output = [...(whole ? [message] : []), ...called];
      const usage = {
        input_tokens: 120,
        output_tokens: 30,
        total_tokens: 150,
        input_tokens_details: { cached_tokens: 100 },
        output_tokens_details: { reasoning_tokens: 10 },
      };
      emit(type, { response: { ...result, output, usage, ...end } });
      response.end();
    },
    drop: () => response.end(),
  };
}
