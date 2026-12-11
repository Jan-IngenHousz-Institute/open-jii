import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { HttpException, Injectable, Logger } from "@nestjs/common";
import type { OnApplicationBootstrap } from "@nestjs/common";
import { McpRegistry } from "@nestjs/mcp";
import type { McpToolEntry } from "@nestjs/mcp";
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

export const MCP_CALL_MESSAGE = "MCP call";

export type McpCallOutcome = "succeeded" | "refused" | "failed";

export type McpCallReason =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_argument"
  | "rejected"
  | "error";

/** What was called: a tool by name, or a resource template by name, never the address read. */
export type McpCallTarget = { tool: string } | { resource: string };

type Settled =
  | { outcome: "succeeded" }
  | { outcome: Exclude<McpCallOutcome, "succeeded">; reason: McpCallReason };

type McpHandler = McpToolEntry["handler"];
type StandardSchema = NonNullable<McpToolEntry["inputSchema"]>["~standard"];
type Validation = Awaited<ReturnType<StandardSchema["validate"]>>;

const REFUSALS: Partial<Record<number, McpCallReason>> = {
  400: "invalid_argument",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  422: "invalid_argument",
};

function statusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  if (!(error instanceof ProtocolError)) return 500;
  const data: unknown = error.data;
  if (typeof data === "object" && data !== null && "status" in data) {
    if (typeof data.status === "number") return data.status;
  }
  return error.code === Number(ProtocolErrorCode.InvalidParams) ? 400 : 500;
}

/** A not-found answer also stands in for a forbidden one, so both are the caller's side. */
export function settle(error: unknown): Settled {
  const status = statusOf(error);
  if (status >= 500) return { outcome: "failed", reason: "error" };
  return { outcome: "refused", reason: REFUSALS[status] ?? "rejected" };
}

/**
 * Writes one line per MCP tool call or resource read: what was called, the agent and researcher
 * from the verified token, the outcome and the time taken, and nothing the agent sent or was
 * answered. Each handler already runs Nest's guards, pipes and filters, so wrapping it sees their
 * refusals; the SDK checks tool arguments before the handler, so input schemas are wrapped too.
 */
@Injectable()
export class McpCalls implements OnApplicationBootstrap {
  private readonly logger = new Logger(McpCalls.name);
  private readonly callers = new AsyncLocalStorage<AuthInfo>();

  constructor(private readonly registry: McpRegistry) {}

  /** Runs one HTTP request as the caller its bearer token was verified for. */
  runAs<T>(caller: AuthInfo, fn: () => T): T {
    return this.callers.run(caller, fn);
  }

  onApplicationBootstrap(): void {
    for (const tool of this.registry.tools) {
      tool.handler = this.recorded({ tool: tool.name }, tool.handler);
      this.recordArguments(tool);
    }
    for (const template of this.registry.resourceTemplates) {
      template.handler = this.recorded({ resource: template.name }, template.handler);
    }
  }

  private recorded(target: McpCallTarget, handler: McpHandler): McpHandler {
    return async (input, context) => {
      const started = performance.now();
      try {
        const value = await handler(input, context);
        this.write(target, context.authInfo, started, { outcome: "succeeded" });
        return value;
      } catch (error) {
        this.write(target, context.authInfo, started, settle(error));
        throw error;
      }
    };
  }

  private recordArguments(tool: McpToolEntry): void {
    const schema = tool.inputSchema;
    if (!schema) return;
    const standard = schema["~standard"];
    const refuse = (started: number) => (result: Validation) => {
      if (result.issues) {
        this.write({ tool: tool.name }, this.callers.getStore(), started, {
          outcome: "refused",
          reason: "invalid_argument",
        });
      }
      return result;
    };
    const recorded: StandardSchema = {
      ...standard,
      validate: (value, options) => {
        const check = refuse(performance.now());
        const result = standard.validate(value, options);
        return result instanceof Promise ? result.then(check) : check(result);
      },
    };
    tool.inputSchema = new Proxy(schema, {
      get: (target, property) =>
        property === "~standard" ? recorded : (Reflect.get(target, property, target) as unknown),
    });
  }

  private write(
    target: McpCallTarget,
    caller: AuthInfo | undefined,
    started: number,
    settled: Settled,
  ) {
    const userId = caller?.extra?.userId;
    this.logger.log({
      msg: MCP_CALL_MESSAGE,
      ...target,
      clientId: caller?.clientId,
      userId: typeof userId === "string" ? userId : undefined,
      ...settled,
      durationMs: Math.round(performance.now() - started),
    });
  }
}
