import {
  ProtocolError,
  ProtocolErrorCode,
  ResourceNotFoundError,
  UriTemplate,
} from "@modelcontextprotocol/server";
import type { AuthInfo, McpServer } from "@modelcontextprotocol/server";
import { HttpException, Injectable, Logger } from "@nestjs/common";
import { ModulesContainer } from "@nestjs/core";
import { McpRegistry } from "@nestjs/mcp";
import type { McpServing, McpToolEntry } from "@nestjs/mcp";
import { AsyncLocalStorage } from "node:async_hooks";
import { performance } from "node:perf_hooks";

import { MCP_SCOPES, TOOL_REGISTRY, WRITE_OPERATION_ANNOTATIONS } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { agentCaller, agentLogClientId, runAsAgent } from "../../../../config/agent-requests";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import { createOperationRegistrar } from "../catalogue/orpc-registrar";
import { OPERATION_CANCELLED_STATUS } from "../dispatch/internal-operation-dispatch";
import { MCP_CALL_MESSAGE, MCP_CALL_OUTCOMES, MCP_CALL_REASONS, UNKNOWN_TARGET } from "./call-log";

export type McpCallOutcome = (typeof MCP_CALL_OUTCOMES)[number];
export type McpCallReason = (typeof MCP_CALL_REASONS)[number];

/** What was called: a tool by name, or a resource template by name, never the address read. */
export type McpCallTarget = { tool: string } | { resource: string };

export type Settled =
  | { outcome: "succeeded" }
  | { outcome: Exclude<McpCallOutcome, "succeeded">; reason: McpCallReason };

const REFUSALS: Partial<Record<number, McpCallReason>> = {
  400: "invalid_argument",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "invalid_argument",
  [OPERATION_CANCELLED_STATUS]: "cancelled",
};

function statusOf(error: unknown): number {
  if (error instanceof HttpException) return error.getStatus();
  if (error instanceof ResourceNotFoundError) return 404;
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

/** The library versions the wrap below reaches into; a boot check names them when it no longer fits. */
const WRAPPED = "@modelcontextprotocol/server 2.4.0 under @nestjs/mcp 0.0.5";

type Method = "tools/call" | "resources/read";
const METHODS: readonly Method[] = ["tools/call", "resources/read"];

interface DispatchRequest {
  method: string;
  params?: Record<string, unknown>;
}
interface DispatchContext {
  mcpReq?: { signal?: AbortSignal };
  http?: { authInfo?: AuthInfo; req?: { signal?: AbortSignal } };
}
type Dispatch = (request: DispatchRequest, ctx: DispatchContext) => Promise<unknown>;

/** The SDK's dispatch table; `_getRequestHandler` is its documented accessor for wrapping. */
interface Dispatcher {
  _getRequestHandler(method: string): Dispatch | undefined;
  _requestHandlers: Map<string, Dispatch>;
}

/** The checks `McpServer` runs around a tool's handler inside its `tools/call` handler. */
interface ToolChecks {
  validateToolInput: (this: McpServer, ...args: unknown[]) => Promise<unknown>;
  validateToolOutput: (this: McpServer, ...args: unknown[]) => Promise<unknown>;
}

interface ServerFactory {
  create: (this: ServerFactory, serving: McpServing) => Promise<McpServer>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isServerFactory(value: unknown): value is ServerFactory {
  return isRecord(value) && typeof value.create === "function";
}

/** The SDK exposes no hook covering both dispatch and schema checks. Verify its private hooks
 * before wrapping them so an incompatible upgrade fails the boot probe. */
function assertSdkHooks(server: unknown): asserts server is ToolChecks & { server: Dispatcher } {
  const checks = isRecord(server) ? server : {};
  const dispatcher = isRecord(checks.server) ? checks.server : {};
  const missing = [
    typeof dispatcher._getRequestHandler !== "function" && "_getRequestHandler",
    !(dispatcher._requestHandlers instanceof Map) && "_requestHandlers",
    typeof checks.validateToolInput !== "function" && "validateToolInput",
    typeof checks.validateToolOutput !== "function" && "validateToolOutput",
    typeof checks.resolveScopeChallenge !== "function" && "resolveScopeChallenge",
  ].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(
      `McpCalls: the MCP server has no ${missing.join(", ")}; written for ${WRAPPED}`,
    );
  }
}

/** One call from dispatch to its first terminal event. */
interface Call {
  /** What the server learned about the call before its answer, which settles it ahead of the answer. */
  settled?: Settled;
  /** The operation the call ran, the one part of an input the line keeps. */
  operation?: string;
}

/**
 * Writes one line per MCP tool call or resource read that reached the SDK's dispatch: what was
 * called, the agent and researcher from the verified token, the outcome, and the time from dispatch
 * to the first terminal event. It never writes what the agent sent or was answered.
 *
 * Outside that boundary, with no line: a request the token check refuses; a body that does not parse
 * as MCP; a 2026-07-28 request the SDK rejects before building a server, such as one whose Mcp-Name
 * header does not match its body (HTTP 400). A call whose dispatch completed is written as it ended
 * even if the transport then fails to deliver the answer. A 2025 batch stops at its first scope
 * challenge, so only that entry would be written; every tool needs only the read scope the token
 * check already demands, so no challenge happens today.
 *
 * `@nestjs/mcp` 0.0.5 builds an SDK server per request and offers no hook on it, so its factory's
 * `create` is wrapped to wrap each server's `tools/call` and `resources/read` dispatch, which sees
 * unknown tools, argument and result checks, scope refusals and cancellation. Each registry handler
 * is wrapped too, only to note the status of a Nest exception the SDK's answer no longer carries.
 * Those are private parts of both libraries, so the boot builds one server and stops the app when
 * any of them is missing, naming the versions the wrap was written for. The basic read
 * probe needs both tool and resource handlers. A factory with tools only, or a filter that hides
 * resources from the probe, will fail this check.
 */
@Injectable()
export class McpCalls {
  private readonly logger = new Logger(McpCalls.name);
  private readonly calls = new AsyncLocalStorage<Call>();
  private readonly tools = new Set<string>();
  private readonly addresses: { name: string; matches: (uri: string) => boolean }[] = [];

  constructor(
    private readonly registry: McpRegistry,
    private readonly modules: ModulesContainer,
    private readonly catalogue: OperationCatalogue,
  ) {}

  async install(
    operations: Parameters<typeof createOperationRegistrar>[0],
    report: (error: unknown, tool: string, request: unknown) => void,
  ): Promise<void> {
    const registrar = createOperationRegistrar(
      operations,
      (error, tool, request) => {
        this.note(settle(error));
        report(error, tool, request);
      },
      this.catalogue.api,
      this.catalogue.stream,
    );
    for (const tool of this.registry.tools) {
      this.tools.add(tool.name);
      tool.handler = this.noting(tool.handler);
    }
    for (const resource of this.registry.resources) {
      this.addresses.push({ name: resource.name, matches: (uri) => uri === resource.uri });
      resource.handler = this.noting(resource.handler);
    }
    for (const template of this.registry.resourceTemplates) {
      const uriTemplate = new UriTemplate(template.uriTemplate);
      this.addresses.push({
        name: template.name,
        matches: (uri) => uriTemplate.match(uri) !== null,
      });
      template.handler = this.noting(template.handler);
    }

    const factory = this.factory();
    const original = factory.create;
    const create = (serving: McpServing) => Reflect.apply(original, factory, [serving]);
    // A library upgrade that moved what the wrap reaches stops the boot here, not every call later.
    const probe: McpServing = {
      era: "modern",
      transport: "http",
      authInfo: { token: "", clientId: "startup", scopes: [MCP_SCOPES.read] },
    };
    const server = await create(probe);
    await registrar.register(server, probe);
    this.watch(server);
    factory.create = async (serving) => {
      const server = await create(serving);
      const hasWrites = await registrar.register(server, serving);
      return this.watch(server, hasWrites);
    };
  }

  private factory(): ServerFactory {
    const factories = new Set<unknown>();
    for (const module of this.modules.values()) {
      for (const provider of module.providers.values()) {
        if (provider.metatype?.name === "McpServerFactory" && provider.instance) {
          factories.add(provider.instance);
        }
      }
    }
    if (factories.size !== 1) {
      throw new Error(
        `McpCalls: found ${factories.size} @nestjs/mcp server factories, not one; written for ${WRAPPED}`,
      );
    }
    const [factory] = factories;
    if (!isServerFactory(factory)) {
      throw new Error(
        `McpCalls: the MCP server factory has no create method; written for ${WRAPPED}`,
      );
    }
    return factory;
  }

  private noting(handler: McpToolEntry["handler"]): McpToolEntry["handler"] {
    return async (input, context) => {
      try {
        const result = await handler(input, context);
        if (
          isErrorResult(result) &&
          result &&
          typeof result === "object" &&
          "structuredContent" in result &&
          isRecord(result.structuredContent) &&
          (result.structuredContent.code === "stale_source" ||
            result.structuredContent.code === "idempotency_conflict")
        )
          this.note({ outcome: "refused", reason: "conflict" });
        return result;
      } catch (error) {
        this.note(settle(error));
        throw error;
      }
    };
  }

  /** Records the canonical operation name without logging arguments. */
  nameOperation(operation: string): void {
    const call = this.calls.getStore();
    if (call) call.operation ??= operation;
  }

  note(settled: Settled): void {
    const call = this.calls.getStore();
    if (call) call.settled ??= settled;
  }

  private watch(server: McpServer, hasWrites = false): McpServer {
    const checks: unknown = server;
    assertSdkHooks(checks);
    const handlers = checks.server;
    const list = handlers._getRequestHandler("tools/list");
    if (!list)
      throw new Error(`McpCalls: the MCP server has no tools/list handler; written for ${WRAPPED}`);
    // Nest shares the registry across requests. Change only this authorization's response.
    const listTools: Dispatch = async (request, ctx) => {
      const result = await list(request, ctx);
      if (!hasWrites) return result;
      if (!isRecord(result) || !Array.isArray(result.tools))
        throw new Error("Unexpected MCP tool list.");
      const tools: unknown[] = result.tools;
      return {
        ...result,
        tools: tools.map((tool) =>
          isRecord(tool) && tool.name === TOOL_REGISTRY.call_operation.name
            ? { ...tool, annotations: WRITE_OPERATION_ANNOTATIONS }
            : tool,
        ),
      };
    };
    handlers._requestHandlers.set("tools/list", listTools);
    if (handlers._getRequestHandler("tools/list") !== listTools)
      throw new Error(
        `McpCalls: the MCP server ignored the tools/list replacement; written for ${WRAPPED}`,
      );
    for (const method of METHODS) {
      const dispatch = handlers._getRequestHandler(method);
      if (typeof dispatch !== "function") {
        throw new Error(
          `McpCalls: the MCP server has no ${method} handler; written for ${WRAPPED}`,
        );
      }
      handlers._requestHandlers.set(method, (request, ctx) =>
        this.dispatch(method, dispatch, request, ctx),
      );
    }

    const validateInput = checks.validateToolInput;
    checks.validateToolInput = async (...args) => {
      try {
        return await Reflect.apply(validateInput, server, args);
      } catch (error) {
        this.note({ outcome: "refused", reason: "invalid_argument" });
        throw error;
      }
    };
    const validateOutput = checks.validateToolOutput;
    checks.validateToolOutput = async (...args) => {
      try {
        return await Reflect.apply(validateOutput, server, args);
      } catch (error) {
        this.note({ outcome: "failed", reason: "invalid_result" });
        throw error;
      }
    };

    const resolve = server.resolveScopeChallenge;
    server.resolveScopeChallenge = async (context) => {
      const started = performance.now();
      const challenge = await resolve(context);
      const method = METHODS.find((name) => name === context.request.method);
      if (challenge && method) {
        this.write(
          this.targetOf(method, context.request.params),
          this.callerOf(context.authInfo),
          started,
          {
            outcome: "refused",
            reason: "insufficient_scope",
          },
        );
      }
      return challenge;
    };
    return server;
  }

  private dispatch(
    method: Method,
    dispatch: Dispatch,
    request: DispatchRequest,
    ctx: DispatchContext,
  ): Promise<unknown> {
    const started = performance.now();
    const target = this.targetOf(method, request.params);
    const caller = this.callerOf(ctx.http?.authInfo);
    const call: Call = {};
    if ("tool" in target) call.operation = this.catalogue.toolOperation(target.tool);
    if ("tool" in target && target.tool === UNKNOWN_TARGET) {
      call.settled = { outcome: "refused", reason: "not_found" };
    }

    // The SDK aborts the first on a cancel notification, and the second aborts when the HTTP
    // request's connection closes, which is how a stateless 2025 client's cancel arrives. Both fire
    // outside the request's context, so the line is written back inside it, with its request id and
    // as an agent's line.
    const inRequest = AsyncLocalStorage.snapshot();
    const signals = [ctx.mcpReq?.signal, ctx.http?.req?.signal].filter((signal) => !!signal);
    let done = false;
    const finish = (settled: Settled) => {
      if (done) return;
      done = true;
      for (const signal of signals) signal.removeEventListener("abort", cancel);
      this.write(target, caller, started, settled, call.operation);
    };
    const cancel = () =>
      inRequest(() => {
        call.operation ??= cancelledOperation(target, request, this.catalogue);
        finish({ outcome: "refused", reason: "cancelled" });
      });
    for (const signal of signals) {
      if (signal.aborted) {
        cancel();
        break;
      }
      signal.addEventListener("abort", cancel, { once: true });
    }

    return this.calls.run(call, async () => {
      try {
        const answer = await dispatch(request, ctx);
        finish(call.settled ?? (isErrorResult(answer) ? FAILED : SUCCEEDED));
        return answer;
      } catch (error) {
        finish(call.settled ?? settle(error));
        throw error;
      }
    });
  }

  /** Records one of the assistant's operations as an agent's call is, under the same log policy. */
  record<T>(tool: ToolName, caller: AuthInfo, run: () => Promise<T>): Promise<T> {
    const started = performance.now();
    const call: Call = {};
    const finish = (settled: Settled) =>
      this.write({ tool }, caller, started, call.settled ?? settled, call.operation);
    return runAsAgent(caller, () =>
      this.calls.run(call, async () => {
        try {
          const result = await run();
          finish(SUCCEEDED);
          return result;
        } catch (error) {
          finish(settle(error));
          throw error;
        }
      }),
    );
  }

  private targetOf(method: Method, params: Record<string, unknown> | undefined): McpCallTarget {
    if (method === "tools/call") {
      const name = params?.name;
      return {
        tool:
          typeof name === "string" &&
          (this.tools.has(name) || this.catalogue.toolOperation(name) !== undefined)
            ? name
            : UNKNOWN_TARGET,
      };
    }
    const raw = params?.uri;
    const uri = typeof raw === "string" ? URL.parse(raw)?.href : undefined;
    try {
      const address = uri && this.addresses.find(({ matches }) => matches(uri));
      return { resource: address ? address.name : UNKNOWN_TARGET };
    } catch {
      // Classification is diagnostic. The SDK still reads the address and decides the outcome.
      return { resource: UNKNOWN_TARGET };
    }
  }

  private callerOf(authInfo: AuthInfo | undefined): AuthInfo | undefined {
    return authInfo ?? agentCaller();
  }

  private write(
    target: McpCallTarget,
    caller: AuthInfo | undefined,
    started: number,
    settled: Settled,
    operation?: string,
  ): void {
    // The record must never change the answer, so a failing log sink loses the line, not the call.
    try {
      const userId = caller?.extra?.userId;
      this.logger.log({
        msg: MCP_CALL_MESSAGE,
        ...target,
        operation,
        clientId: agentLogClientId(caller),
        userId: typeof userId === "string" ? userId : undefined,
        ...settled,
        durationMs: Math.round(performance.now() - started),
      });
    } catch {
      // Nothing else can be told.
    }
  }
}

const SUCCEEDED: Settled = { outcome: "succeeded" };
const FAILED: Settled = { outcome: "failed", reason: "error" };

// A disconnect can precede the handler. Keep only a name found in the catalogue.
function cancelledOperation(
  target: McpCallTarget,
  request: DispatchRequest,
  catalogue: OperationCatalogue,
): string | undefined {
  if (!("tool" in target) || target.tool !== TOOL_REGISTRY.call_operation.name) return undefined;
  const args = request.params?.arguments;
  if (typeof args !== "object" || args === null || !("name" in args)) return undefined;
  return typeof args.name === "string" && catalogue.method(args.name) ? args.name : undefined;
}

function isErrorResult(answer: unknown): boolean {
  return (
    typeof answer === "object" && answer !== null && "isError" in answer && answer.isError === true
  );
}
