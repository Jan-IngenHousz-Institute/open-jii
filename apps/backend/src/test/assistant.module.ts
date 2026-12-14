import { AgentFunction, AiExecutionContext, AiModule, AiService } from "@nestjs/ai";
import { FakeModel } from "@nestjs/ai/testing";
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  Module,
  Optional,
  Post,
  Req,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import type {
  CallHandler,
  DynamicModule,
  ExecutionContext,
  NestInterceptor,
  Provider,
} from "@nestjs/common";
import { APP_INTERCEPTOR } from "@nestjs/core";
import { createUIMessageStreamResponse } from "ai";
import type { UIMessageChunk } from "ai";
import type { Request, Response } from "express";
import { randomUUID } from "node:crypto";
import { pipeline } from "node:stream/promises";
import { Observable, fromEvent, takeUntil } from "rxjs";

import {
  assistantRequest,
  assistantStreamPath,
} from "@repo/api/domains/assistant/assistant-spike.schema";
import type {
  AssistantRequest,
  AssistantUsage,
} from "@repo/api/domains/assistant/assistant-spike.schema";
import { TOOL_NAMES } from "@repo/mcp/tool-registry";

import { privateRead, assistantRead } from "../common/utils/private-read";
import { ListMyOrganizationsUseCase } from "../organizations/application/use-cases/list-my-organizations/list-my-organizations";
import { OrganizationModule } from "../organizations/organization.module";
import { AssistantModel, outputLimit } from "./assistant-model";
import { AssistantQueries } from "./assistant-queries";

export type { AssistantRequest };
export abstract class DatabricksRuntime {
  abstract stream(
    body: AssistantRequest,
    request: Request,
    response: Response,
    signal: AbortSignal,
  ): Promise<void>;
}

@Injectable()
class PaperLibrary {
  @AgentFunction({ name: "list_papers" })
  papers() {
    return ["Leaf area"];
  }
}

@Injectable()
class AssistantTools implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    if (context.getType<string>() !== "ai") return next.handle();
    const status =
      process.env.NODE_ENV === "test" ? process.env.ASSISTANT_TEST_TOOL_STATUS : undefined;
    if (status === "401" || status === "403")
      throw new HttpException("Tool denied (" + status + ")", Number(status));
    const { signal } = AiExecutionContext.create(context).getContext();
    signal.throwIfAborted();
    return new Observable((subscriber) =>
      assistantRead.run(signal, () =>
        privateRead.run(signal, () =>
          next
            .handle()
            .pipe(takeUntil(fromEvent(signal, "abort")))
            .subscribe(subscriber),
        ),
      ),
    );
  }
}

type Turn = AssistantUsage & {
  turnId: string;
  durationMs: number;
  status: "completed" | "failed" | "stopped";
  tools: string[];
};

@Injectable()
export class AssistantTurns {
  private readonly logger = new Logger(AssistantTurns.name);
  record(turn: Turn) {
    this.logger.log({ msg: "Assistant turn", ...turn });
  }
}

@Controller("assistant-spike")
class TestReads {
  constructor(private readonly ai: AiService) {}
  @Post("read")
  async read(@Req() request: Request) {
    const result = await this.ai.generateText({
      model: new FakeModel([
        { toolCalls: [{ name: "who_am_i" }, { name: "list_experiments" }] },
        "Done",
      ]),
      tools: ["who_am_i", "list_experiments"],
      caller: { request },
      prompt: "Who am I and which experiments can I see?",
      maxSteps: 2,
    });
    return result.toolResults;
  }
}

type SignedIn = Request & {
  user: { id: string };
  session: { session: { activeOrganizationId?: string | null } };
};

@Controller()
class AssistantController {
  constructor(
    private readonly ai: AiService,
    private readonly model: AssistantModel,
    private readonly organizations: ListMyOrganizationsUseCase,
    private readonly turns: AssistantTurns,
    @Optional() private readonly databricks?: DatabricksRuntime,
  ) {}

  @Post(assistantStreamPath)
  async stream(@Body() raw: unknown, @Req() request: SignedIn, @Res() response: Response) {
    const parsed = assistantRequest.safeParse(raw);
    if (!parsed.success) throw new BadRequestException("Invalid assistant request");
    const { data: body } = parsed;
    const turnId = randomUUID();
    response.status(200).setHeader("X-Assistant-Turn-Id", turnId);
    const stop = new AbortController();
    const disconnect = () => {
      if (!response.writableFinished) stop.abort();
    };
    response.once("close", disconnect);
    const { signal } = stop;
    if (body.runtime === "databricks") {
      if (!this.databricks) throw new ServiceUnavailableException("Databricks runtime unavailable");
      return this.databricks.stream(body, request, response, signal);
    }
    const start = performance.now();
    const turn: Turn = {
      turnId,
      durationMs: 0,
      status: "failed",
      inputTokens: null,
      outputTokens: null,
      tools: [],
    };
    try {
      const memberships = await this.organizations.execute(request.user.id);
      if (memberships.isFailure())
        throw new ServiceUnavailableException("Membership lookup failed");
      const active = request.session.session.activeOrganizationId;
      const org = memberships.value.find((item) => (active ? item.id === active : item.isPersonal));
      if (!org) throw new ForbiddenException("Organization membership required");
      signal.throwIfAborted();
      const measured = new Set<number>();
      function record(step: number, inputTokens: number, outputTokens: number) {
        if (measured.has(step)) return;
        measured.add(step);
        turn.inputTokens = (turn.inputTokens ?? 0) + inputTokens;
        turn.outputTokens = (turn.outputTokens ?? 0) + outputTokens;
      }
      const model = this.model.create(
        {
          researcher_id: request.user.id,
          organization_id: org.id,
          turn_id: turnId,
        },
        record,
      );
      const result = this.ai.streamText({
        model,
        prompt: body.message,
        caller: { request },
        tools: TOOL_NAMES,
        maxSteps: 5,
        maxOutputTokens: outputLimit,
        retry: false,
        fallback: false,
        providerOptions: {
          openai: {
            forceReasoning: true,
            reasoningEffort: "medium",
            store: false,
            include: ["reasoning.encrypted_content"],
            parallelToolCalls: false,
            strictJsonSchema: false,
          },
        },
        abortSignal: signal,
        onUsage: ({ step, usage }) => {
          if (usage.inputTokens > 0) record(step, usage.inputTokens, usage.outputTokens);
        },
      });
      const stream = result.toUIMessageStream().pipeThrough(
        new TransformStream<UIMessageChunk, UIMessageChunk>({
          transform(chunk, out) {
            if (chunk.type.startsWith("reasoning")) return;
            if ("providerMetadata" in chunk) delete chunk.providerMetadata;
            if (
              chunk.type === "tool-input-available" &&
              TOOL_NAMES.some((n) => n === chunk.toolName)
            )
              turn.tools.push(chunk.toolName);
            if (chunk.type === "finish") {
              turn.status = "completed";
              out.enqueue({
                type: "data-usage",
                transient: true,
                data: { inputTokens: turn.inputTokens, outputTokens: turn.outputTokens },
              });
            }
            out.enqueue(chunk);
          },
        }),
      );
      const sse = createUIMessageStreamResponse({ stream });
      sse.headers.forEach((v, k) => response.setHeader(k, v));
      response.flushHeaders();
      if (sse.body) await pipeline(sse.body, response, { signal });
    } catch (error) {
      if (!signal.aborted && !response.headersSent) {
        if (error instanceof HttpException) throw error;
        throw new ServiceUnavailableException("Assistant unavailable");
      }
    } finally {
      response.off("close", disconnect);
      if (signal.aborted) turn.status = "stopped";
      turn.durationMs = Math.round(performance.now() - start);
      this.turns.record(turn);
    }
  }
}

@Module({
  imports: [OrganizationModule, AiModule.forRoot({ models: { default: new FakeModel() } })],
  providers: [
    AssistantQueries,
    AssistantTurns,
    AssistantModel,
    { provide: APP_INTERCEPTOR, useClass: AssistantTools },
    ...(process.env.NODE_ENV === "test" ? [PaperLibrary] : []),
  ],
  controllers: [AssistantController, ...(process.env.NODE_ENV === "test" ? [TestReads] : [])],
})
export class AssistantModule {
  static register(...providers: Provider[]): DynamicModule {
    return { module: AssistantModule, providers };
  }
}
