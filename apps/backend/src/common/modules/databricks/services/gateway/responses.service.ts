import { Injectable } from "@nestjs/common";
import { chat, EventType, maxIterations } from "@tanstack/ai";
import type { ChatMiddleware } from "@tanstack/ai";
import { openaiCompatibleText } from "@tanstack/ai-openai/compatible";
import { z } from "zod";

import { AnswerModelError } from "../../../../../assistant/core/ports/answer-model.port";
import type {
  AnswerChunk,
  AnswerModel,
  AnswerRequest,
} from "../../../../../assistant/core/ports/answer-model.port";
import { DatabricksAuthService } from "../auth/auth.service";
import { DatabricksConfigService } from "../config/config.service";
import { DatabricksGatewayService } from "./gateway.service";

const zRequestBody = z.looseObject({ model: z.string(), stream: z.literal(true) });

/** Streams answers from OpenAI models through the AI gateway of the Databricks workspace. */
@Injectable()
export class DatabricksResponsesService implements AnswerModel {
  public static readonly MAX_MODEL_CALLS = 12;
  // Reasoning counts too. The text itself is limited to about 5,000 tokens.
  public static readonly MAX_OUTPUT_TOKENS = 8192;
  // Short enough to leave time for a second attempt within one answer's time limit.
  public static readonly HEADERS_TIMEOUT_MS = 30_000;

  constructor(
    private readonly authService: DatabricksAuthService,
    private readonly configService: DatabricksConfigService,
  ) {}

  async *answer(request: AnswerRequest): AsyncGenerator<AnswerChunk> {
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    request.signal.addEventListener("abort", abort, { once: true });
    if (request.signal.aborted) abort();

    const call: { status: number | null } = { status: null };
    const used: AnswerChunk[] = [];
    const end: { reason: string | null } = { reason: null };
    const middleware: ChatMiddleware = {
      onUsage: (_, { promptTokens, completionTokens, promptTokensDetails }) => {
        const usage = {
          inputTokens: promptTokens,
          cachedInputTokens: promptTokensDetails?.cachedTokens ?? 0,
          outputTokens: completionTokens,
        };
        used.push({ type: "usage", usage });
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
          fetch: this.fetchFor(request, model, abortController.signal, call),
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
        agentLoopStrategy: maxIterations(DatabricksResponsesService.MAX_MODEL_CALLS),
        middleware: [middleware],
        abortController,
        // Its own error log holds what the provider said.
        debug: false,
      });

      let errorCode: string | undefined;
      let hasFailed = false;
      for await (const chunk of chunks) {
        yield* used.splice(0);
        if (chunk.type === EventType.TEXT_MESSAGE_CONTENT)
          yield { type: "text", text: chunk.delta };
        if (chunk.type === EventType.RUN_ERROR) {
          hasFailed = true;
          errorCode = chunk.code;
        }
      }
      yield* used.splice(0);

      const { status } = call;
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

  private get baseUrl(): string {
    return `${this.configService.getHost()}${DatabricksGatewayService.GATEWAY_ENDPOINT}`;
  }

  /** Sends only what the gateway expects, with a current token and nothing of the SDK's own. */
  private fetchFor(
    { turnId, userId, organizationId, confirmSend }: AnswerRequest,
    model: string,
    signal: AbortSignal,
    call: { status: number | null },
  ): typeof fetch {
    const url = `${this.baseUrl}/responses`;
    return async (input: string | URL | Request, init?: RequestInit) => {
      call.status = null;
      const body = zRequestBody.parse(JSON.parse(z.string().parse(init?.body)));
      if (input !== url || body.model !== model) throw new Error("Unexpected gateway request");
      // The gateway refuses the field, whatever its value.
      delete body.store;

      const token = await this.authService.getAccessToken();
      if (token.isFailure()) throw token.error;

      // Last, because the account can be closed while the token is on its way.
      if (!(await confirmSend())) throw new Error("The question may no longer be sent");

      const tags = { turn_id: turnId, user_id: userId, organization_id: organizationId };
      const silence = new AbortController();
      const timeout = setTimeout(
        () => silence.abort(),
        DatabricksResponsesService.HEADERS_TIMEOUT_MS,
      );
      const signals = [signal, silence.signal, init?.signal].filter((given) => given != null);
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token.value}`,
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "Databricks-Ai-Gateway-Request-Tags": JSON.stringify(
            Object.fromEntries(Object.entries(tags).filter(([, value]) => value !== null)),
          ),
        },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.any(signals),
      }).finally(() => clearTimeout(timeout));
      call.status = response.status;
      // It can have been revoked before its time was up.
      if (response.status === 401) this.authService.clearTokenCache();
      if (!response.ok) {
        // Not read, because it can repeat the question.
        await response.body?.cancel();
        throw new Error("The gateway refused the request");
      }
      return response;
    };
  }
}

/** Only these say something about the question. Every other status is a fault in between. */
const REFUSED_STATUSES = [400, 413, 422];

function failureOf(status: number | null, code: string | undefined) {
  const isRefused = code === "refusal" || (status !== null && REFUSED_STATUSES.includes(status));
  return isRefused ? "provider_refused" : "provider_error";
}
