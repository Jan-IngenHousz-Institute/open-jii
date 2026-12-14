import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { ModuleRef } from "@nestjs/core";
import type { Request, Response } from "express";
import { once } from "node:events";
import { z } from "zod";

import type { DatabaseInstance } from "@repo/database";
import { TOOL_NAMES } from "@repo/mcp/tool-registry";

import { DatabricksAuthService } from "../common/modules/databricks/services/auth/auth.service";
import { mintAssistantGrant } from "../mcp/assistant-grant";
import { ListMyOrganizationsUseCase } from "../organizations/application/use-cases/list-my-organizations/list-my-organizations";
import { AssistantModule, AssistantTurns, DatabricksRuntime } from "./assistant.module";
import type { AssistantRequest } from "./assistant.module";

const id = z.string().min(1);
const tokens = z.number().int().nonnegative().nullable();
const chunk = z.discriminatedUnion("type", [
  z.object({ type: z.literal("run.started") }),
  z.object({ type: z.literal("step-usage"), inputTokens: tokens, outputTokens: tokens }),
  z.object({ type: z.literal("start") }),
  z.object({ type: z.literal("text-start"), id }),
  z.object({ type: z.literal("text-delta"), id, delta: z.string() }),
  z.object({ type: z.literal("text-end"), id }),
  z.object({
    type: z.literal("tool-input-available"),
    toolCallId: id,
    toolName: z.enum(TOOL_NAMES),
    input: z.record(z.string(), z.unknown()),
  }),
  z.object({ type: z.literal("tool-output-available"), toolCallId: id, output: z.unknown() }),
  z.object({
    type: z.literal("tool-output-error"),
    toolCallId: id,
    errorText: z.literal("Read unavailable"),
  }),
  z.object({
    type: z.literal("data-usage"),
    transient: z.literal(true),
    data: z.object({ inputTokens: tokens, outputTokens: tokens }),
  }),
  z.object({ type: z.literal("finish"), finishReason: z.literal("stop") }),
  z.object({ type: z.literal("error"), errorText: z.literal("Assistant turn failed") }),
]);

async function* eventLines(body: ReadableStream<Uint8Array<ArrayBuffer>>) {
  const reader = body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      buffer += value;
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      if (buffer.length > 1048576) throw new Error();
      yield* lines;
    }
  } finally {
    await reader.cancel();
  }
}

@Injectable()
export class AppRelay extends DatabricksRuntime {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly modules: ModuleRef,
    private readonly organizations: ListMyOrganizationsUseCase,
    private readonly turns: AssistantTurns,
  ) {
    super();
  }

  private async appHeaders(url: string): Promise<Record<string, string>> {
    if (/^http:\/\/127\.0\.0\.1:\d+$/.test(url)) return {};
    if (!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.databricksapps\.com$/.test(url)) throw new Error();
    const auth = this.modules.get(DatabricksAuthService, { strict: false });
    const result = await auth.getAccessToken();
    if (result.isFailure()) throw new Error();
    return { Authorization: "Bearer " + result.value };
  }

  async stream(body: AssistantRequest, request: Request, response: Response, stop: AbortSignal) {
    const started = performance.now();
    const turnId = String(response.getHeader("X-Assistant-Turn-Id"));
    const turn: Parameters<AssistantTurns["record"]>[0] = {
      turnId,
      durationMs: 0,
      tools: [],
      status: "failed",
      inputTokens: null,
      outputTokens: null,
    };
    const signal = AbortSignal.any([stop, AbortSignal.timeout(130000)]);
    let revoke: (() => void) | undefined;
    try {
      const session = z
        .object({ user: z.object({ id: z.guid() }), session: z.object({ id: z.guid() }) })
        .safeParse((request as Request & { session?: unknown }).session);
      if (!session.success || request.headers["x-api-key"]) throw new UnauthorizedException();
      const userId = session.data.user.id;
      const url = process.env.ASSISTANT_APP_URL ?? "";
      const auth = await this.appHeaders(url);
      const memberships = await this.organizations.execute(userId);
      if (memberships.isFailure()) throw new ServiceUnavailableException();
      signal.throwIfAborted();
      const grant = await mintAssistantGrant(this.db, userId, session.data.session.id);
      revoke = grant.revoke;
      signal.addEventListener("abort", revoke, { once: true });
      const org = memberships.value.find((item) =>
        grant.organizationId ? item.id === grant.organizationId : item.isPersonal,
      );
      if (!org) throw new ForbiddenException();
      const upstream = await fetch(url + "/api/invocations", {
        method: "POST",
        redirect: "error",
        signal,
        headers: {
          ...auth,
          "Content-Type": "application/json",
          "X-OpenJII-MCP-Token": grant.token,
          "X-Routing-Key": turnId,
        },
        body: JSON.stringify({
          id: turnId,
          stream: true,
          input: { message: body.message, researcher_id: userId, organization_id: org.id },
        }),
      });
      if (
        !upstream.ok ||
        !upstream.body ||
        !upstream.headers.get("content-type")?.startsWith("text/event-stream")
      ) {
        await upstream.body?.cancel();
        throw new ServiceUnavailableException();
      }
      response.set({
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        "x-vercel-ai-ui-message-stream": "v1",
        "X-Accel-Buffering": "no",
      });
      response.flushHeaders();
      const lines = eventLines(upstream.body);
      let terminal = false;
      for await (const line of lines) {
        if (terminal || !line.startsWith("data:")) continue;
        const event = chunk.parse(JSON.parse(line.slice(5)));
        if (event.type === "run.started") continue;
        if (event.type === "step-usage") {
          turn.inputTokens = event.inputTokens;
          turn.outputTokens = event.outputTokens;
          continue;
        }
        if (event.type === "tool-input-available") turn.tools.push(event.toolName);
        if (event.type === "data-usage") Object.assign(turn, event.data);
        if (event.type === "finish") turn.status = "completed";
        if (!response.write("data: " + JSON.stringify(event) + "\n\n"))
          await once(response, "drain", { signal });
        if (event.type === "finish" || event.type === "error") {
          terminal = true;
        }
      }
      if (!terminal) throw new Error();
      response.end("data: [DONE]\n\n");
    } catch (error) {
      if (stop.aborted) {
        turn.status = "stopped";
        return;
      }
      if (!response.headersSent) {
        if (error instanceof HttpException) throw error;
        throw new ServiceUnavailableException("Assistant unavailable");
      }
      response.end(
        'data: {"type":"error","errorText":"Assistant turn failed"}\n\ndata: [DONE]\n\n',
      );
    } finally {
      if (revoke) {
        signal.removeEventListener("abort", revoke);
        revoke();
      }
      turn.durationMs = Math.round(performance.now() - started);
      this.turns.record(turn);
    }
  }
}

export const assistantWithApp = AssistantModule.register({
  provide: DatabricksRuntime,
  useClass: AppRelay,
});
