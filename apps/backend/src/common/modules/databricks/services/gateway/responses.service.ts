import { Injectable } from "@nestjs/common";
import { chat, EventType, maxIterations } from "@tanstack/ai";
import type { ChatMiddleware } from "@tanstack/ai";
import { openaiCompatibleText } from "@tanstack/ai-openai/compatible";
import { z } from "zod";

import { AnswerModelError } from "../../../../../assistant/core/ports/answer-model.port";
import type {
  AnswerModel,
  AnswerRequest,
  DecisionRequest,
} from "../../../../../assistant/core/ports/answer-model.port";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksConfigService } from "../config/config.service";
import { DatabricksGatewayService } from "./gateway.service";
import { isRefusal, tagHeader } from "./gateway.types";

const zRequestBody = z.looseObject({ model: z.string(), stream: z.literal(true) });

const zDecision = z.object({
  status: z.literal("completed"),
  output: z.array(
    z.looseObject({
      content: z.array(z.looseObject({ type: z.string(), text: z.string().optional() })).nullish(),
    }),
  ),
});
const zDecisionUsage = z.object({
  usage: z.object({
    input_tokens: z.int(),
    input_tokens_details: z.object({ cached_tokens: z.int() }).nullish(),
    output_tokens: z.int(),
  }),
});

/** Streams answers from OpenAI models through the AI gateway of the Databricks workspace. */
@Injectable()
export class DatabricksResponsesService implements AnswerModel {
  // Reasoning counts too. The text itself is limited to about 5,000 tokens.
  public static readonly MAX_OUTPUT_TOKENS = 8192;
  // For a decision, with its reasoning.
  public static readonly MAX_DECISION_TOKENS = 1200;
  // Short enough to leave time for a second attempt within one answer's time limit.
  public static readonly HEADERS_TIMEOUT_MS = 30_000;

  constructor(
    private readonly authService: DatabricksAuthService,
    private readonly configService: DatabricksConfigService,
  ) {}

  async *answer(request: AnswerRequest): AsyncGenerator<string> {
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();

    const calls: { count: number; status: number | null } = { count: 0, status: null };
    const end: { reason: string | null } = { reason: null };
    const middleware: ChatMiddleware = {
      onUsage: (_, { promptTokens, completionTokens, promptTokensDetails }) => {
        request.onUsage({
          inputTokens: promptTokens,
          cachedInputTokens: promptTokensDetails?.cachedTokens ?? 0,
          outputTokens: completionTokens,
        });
      },
      onFinish: (_, info) => {
        end.reason = info.finishReason;
      },
    };

    try {
      const model = `system.ai.${request.model}`;
      const chunks = chat({
        adapter: openaiCompatibleText(model, {
          api: "responses",
          baseURL: this.baseUrl,
          apiKey: "set-per-request",
          fetch: this.fetchFor(request, model, abortController.signal, calls),
          maxRetries: 0,
          logLevel: "off",
        }),
        threadId: request.turnId,
        systemPrompts: request.messages.flatMap(({ role, content }) =>
          role === "system" ? [content] : [],
        ),
        messages: request.messages.flatMap(({ role, content }) =>
          role === "system" ? [] : [{ role, content }],
        ),
        modelOptions: {
          reasoning: { effort: request.effort },
          include: ["reasoning.encrypted_content"],
          max_output_tokens: DatabricksResponsesService.MAX_OUTPUT_TOKENS,
          parallel_tool_calls: false,
        },
        // Without their schemas, so the SDK neither rewrites nor checks an input. `fetchFor` sends
        // the schemas, and each tool checks its own input.
        tools: request.tools.map(({ name, description, run }) => ({
          ...{ name, description, execute: run },
        })),
        toolExecution: "sequential",
        agentLoopStrategy: maxIterations(request.maxCalls),
        middleware: [middleware],
        abortController,
        // Its own error log holds what the provider said.
        debug: false,
      });

      let errorCode: string | undefined;
      let hasFailed = false;
      for await (const chunk of chunks) {
        if (chunk.type === EventType.TEXT_MESSAGE_CONTENT) yield chunk.delta;
        if (chunk.type === EventType.RUN_ERROR) {
          hasFailed = true;
          errorCode = chunk.code;
        }
      }

      const { status } = calls;
      if (hasFailed) throw new AnswerModelError(failureOf(status, errorCode), status);
      if (end.reason === "length") throw new AnswerModelError("answer_too_long", status);
      if (end.reason === "content_filter") throw new AnswerModelError("provider_refused", status);
      if (end.reason !== "stop") throw new AnswerModelError("provider_error", status);
    } finally {
      request.signal.removeEventListener("abort", abort);
      // Ends the provider's request when the answer is left halfway.
      abort();
    }
  }

  async decide(request: DecisionRequest): Promise<unknown> {
    const { instructions, input, schema, effort } = request;
    const format = { type: "json_schema", name: "decision", strict: true, schema };
    const body = {
      ...{ model: `system.ai.${request.model}`, instructions },
      input: [{ role: "user", content: input }],
      reasoning: { effort },
      max_output_tokens: DatabricksResponsesService.MAX_DECISION_TOKENS,
      text: { format },
    };
    let status: number | null = null;
    try {
      const response = await this.send(request, JSON.stringify(body), request.signal);
      status = response.status;
      if (!response.ok) throw new Error("The gateway refused the request");

      const reply: unknown = await response.json();
      const usage = zDecisionUsage.safeParse(reply).data?.usage;
      if (usage) {
        request.onUsage({
          inputTokens: usage.input_tokens,
          cachedInputTokens: usage.input_tokens_details?.cached_tokens ?? 0,
          outputTokens: usage.output_tokens,
        });
      }
      const said = zDecision.parse(reply).output.flatMap(({ content }) => content ?? []);
      const texts = said.filter(({ type }) => type === "output_text");
      return JSON.parse(texts.map(({ text }) => text ?? "").join(""));
    } catch {
      // What went wrong can repeat what was sent.
      throw new AnswerModelError(failureOf(status, undefined), status);
    }
  }

  private get baseUrl(): string {
    return `${this.configService.getHost()}${DatabricksGatewayService.GATEWAY_ENDPOINT}`;
  }

  private get url(): string {
    return `${this.baseUrl}/responses`;
  }

  /** Sends only what the gateway expects, and nothing of the SDK's own. */
  private fetchFor(
    request: AnswerRequest,
    model: string,
    signal: AbortSignal,
    calls: { count: number; status: number | null },
  ): typeof fetch {
    const { tools, maxCalls } = request;
    return async (input: string | URL | Request, init?: RequestInit) => {
      calls.status = null;
      const body = zRequestBody.parse(JSON.parse(z.string().parse(init?.body)));
      if (input !== this.url || body.model !== model) throw new Error("Unexpected gateway request");
      // The gateway refuses the field, whatever its value.
      delete body.store;
      if (tools.length > 0) {
        body.tools = tools.map(({ name, description, inputSchema }) => ({
          ...{ type: "function", name, description, parameters: inputSchema, strict: false },
        }));
        // The last call has to answer with what the tools have found by then.
        calls.count += 1;
        if (calls.count === maxCalls) body.tool_choice = "none";
      }
      const signals = [signal, init?.signal].filter((given) => given != null);
      const response = await this.send(request, JSON.stringify(body), AbortSignal.any(signals));
      calls.status = response.status;
      if (!response.ok) throw new Error("The gateway refused the request");
      return response;
    };
  }

  /** Sends one request with a current token. A refusal comes back without its body. */
  private async send(
    { turnId, userId, organizationId, confirmSend }: AnswerRequest | DecisionRequest,
    body: string,
    signal: AbortSignal,
  ): Promise<Response> {
    const token = await this.authService.getAccessToken();
    if (token.isFailure()) throw token.error;

    // Last, because the account can be closed while the token is on its way.
    if (!(await confirmSend(body.length))) throw new Error("The question may no longer be sent");

    const silence = new AbortController();
    const timeout = setTimeout(
      () => silence.abort(),
      DatabricksResponsesService.HEADERS_TIMEOUT_MS,
    );
    const response = await fetch(this.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token.value}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream, application/json",
        ...tagHeader({ turnId, userId, organizationId }),
      },
      body,
      redirect: "error",
      signal: AbortSignal.any([signal, silence.signal]),
    }).finally(() => clearTimeout(timeout));
    // It can have been revoked before its time was up.
    if (response.status === 401) this.authService.clearTokenCache();
    // Not read, because it can repeat the question.
    if (!response.ok) await response.body?.cancel();
    return response;
  }
}

function failureOf(status: number | null, code: string | undefined) {
  return code === "refusal" || isRefusal(status) ? "provider_refused" : "provider_error";
}
