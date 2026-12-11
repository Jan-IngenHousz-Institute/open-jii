import { ProtocolError, ProtocolErrorCode } from "@modelcontextprotocol/server";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { HttpException, Injectable, Logger } from "@nestjs/common";
import type { OnApplicationBootstrap } from "@nestjs/common";
import { McpRegistry } from "@nestjs/mcp";
import type { McpToolEntry } from "@nestjs/mcp";
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

export const MCP_TOOL_CALL_MESSAGE = "MCP tool call";

export type McpToolCallOutcome = "succeeded" | "refused" | "failed";

export type McpToolCallReason =
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "invalid_argument"
  | "rejected"
  | "error";

type Settled =
  | { outcome: "succeeded" }
  | { outcome: Exclude<McpToolCallOutcome, "succeeded">; reason: McpToolCallReason };

type StandardSchema = NonNullable<McpToolEntry["inputSchema"]>["~standard"];
type Validation = Awaited<ReturnType<StandardSchema["validate"]>>;

const REFUSALS: Partial<Record<number, McpToolCallReason>> = {
  400: "invalid_argument",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  422: "invalid_argument",
};

/** A not-found answer also stands in for a forbidden one, so both are the caller's side. */
export function settle(error: unknown): Settled {
  const status =
    error instanceof HttpException
      ? error.getStatus()
      : error instanceof ProtocolError && error.code === Number(ProtocolErrorCode.InvalidParams)
        ? 400
        : 500;
  if (status >= 500) return { outcome: "failed", reason: "error" };
  return { outcome: "refused", reason: REFUSALS[status] ?? "rejected" };
}

/**
 * Writes one line per MCP tool call: the tool, the agent and researcher from the verified token,
 * the outcome and the time taken, and nothing the agent sent or the tool answered. Each tool's
 * handler already runs Nest's guards, pipes and filters, so wrapping it sees their refusals; the
 * SDK checks arguments before the handler, so the input schema is wrapped as well.
 */
@Injectable()
export class McpToolCalls implements OnApplicationBootstrap {
  private readonly logger = new Logger(McpToolCalls.name);
  private readonly callers = new AsyncLocalStorage<AuthInfo>();

  constructor(private readonly registry: McpRegistry) {}

  /** Runs one HTTP request as the caller its bearer token was verified for. */
  runAs<T>(caller: AuthInfo, fn: () => T): T {
    return this.callers.run(caller, fn);
  }

  onApplicationBootstrap(): void {
    for (const tool of this.registry.tools) {
      this.record(tool);
    }
  }

  private record(tool: McpToolEntry): void {
    const handler = tool.handler;
    tool.handler = async (input, context) => {
      const started = performance.now();
      try {
        const value = await handler(input, context);
        this.write(tool.name, context.authInfo, started, { outcome: "succeeded" });
        return value;
      } catch (error) {
        this.write(tool.name, context.authInfo, started, settle(error));
        throw error;
      }
    };

    const schema = tool.inputSchema;
    if (!schema) return;
    const standard = schema["~standard"];
    const refuse = (started: number) => (result: Validation) => {
      if (result.issues) {
        this.write(tool.name, this.callers.getStore(), started, {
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

  private write(tool: string, caller: AuthInfo | undefined, started: number, settled: Settled) {
    const userId = caller?.extra?.userId;
    this.logger.log({
      msg: MCP_TOOL_CALL_MESSAGE,
      tool,
      clientId: caller?.clientId,
      userId: typeof userId === "string" ? userId : undefined,
      ...settled,
      durationMs: Math.round(performance.now() - started),
    });
  }
}
