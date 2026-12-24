import { HttpException, Inject, Injectable, InternalServerErrorException } from "@nestjs/common";
import { McpRegistry } from "@nestjs/mcp";
import type { McpContext, McpToolEntry } from "@nestjs/mcp";
import { z } from "zod";

import { agentWritesEnabled } from "@repo/auth/mcp";
import type { DatabaseInstance, Transaction } from "@repo/database";
import { MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { ErrorReporterService } from "../../../analytics/services/errors/error-reporter.service";
import { reportMcpFailure } from "../../../analytics/services/errors/error-reporting.filter";
import { McpIdentity } from "../auth/mcp-tokens";
import { SessionAuthority } from "../auth/session-authority";
import type { AssistantCaller } from "../auth/session-authority";
import { McpCalls } from "../calls/mcp-calls";
import { publishSchema } from "../catalogue/contract-operations";
import { findOperations, OperationCatalogue } from "../catalogue/operation-catalogue";
import { invalidInput } from "./operation-guidance";
import { callInput, findInput, OperationTools } from "./operation-tools";

type Tool = (typeof TOOL_REGISTRY)[ToolName];

/** What a connected app has with basic access, except for asking who it works for. */
type AssistantTool = Exclude<Tool, { area: "account" }>;
export type AssistantToolName = AssistantTool["name"];

const isAssistantTool = (tool: Tool): tool is AssistantTool =>
  tool.scopes.includes(MCP_SCOPES.read) && tool.area !== "account";

const zStructured = z.object({ structuredContent: z.record(z.string(), z.unknown()) });

/** The researcher's yes to one change, exactly as it was shown to them. */
export interface ChangeApproval {
  operation: string;
  inputDigest: string;
}

/** Nothing was sent or recorded. A yes to exactly this operation and digest lets the change run. */
export class ApprovalRequired extends HttpException implements ChangeApproval {
  constructor(
    readonly operation: string,
    readonly inputDigest: string,
  ) {
    super("This change needs the researcher's approval. Nothing was sent.", 403);
  }
}

export interface AssistantCall {
  name: string;
  input: Record<string, unknown>;
  idempotencyKey?: string;
  approval?: ChangeApproval;
}

/**
 * Runs openJII operations for a researcher using the in-app assistant: the operations a connected app
 * with read and write approval has, on the same path, with the web session in place of an OAuth grant.
 */
@Injectable()
export class AssistantOperations {
  constructor(
    @Inject("DATABASE") private readonly db: DatabaseInstance,
    private readonly identity: McpIdentity,
    private readonly catalogue: OperationCatalogue,
    private readonly operations: OperationTools,
    private readonly calls: McpCalls,
    private readonly reporter: ErrorReporterService,
    private readonly registry: McpRegistry,
  ) {}

  /** The tools as connected apps get them. */
  tools() {
    return Object.values(TOOL_REGISTRY)
      .filter(isAssistantTool)
      .map(({ name, description }) => ({
        name,
        description,
        inputSchema: publishSchema(this.entry(name).inputSchema, "input"),
      }));
  }

  /**
   * Runs a tool and gives the content a connected app would get. Throws an HttpException whose
   * message is safe to show the model.
   */
  async use(
    caller: AssistantCaller,
    tool: AssistantToolName,
    input: unknown,
    signal: AbortSignal,
  ): Promise<unknown> {
    if (tool === "find_operation") {
      return { operations: await this.find(caller, checked(findInput, input).query) };
    }
    if (tool === "call_operation") return this.call(caller, checked(callInput, input), signal);

    const authority = this.authorityFor(caller);
    return this.record(tool, authority, async () => {
      const { handler, inputSchema } = this.entry(tool);
      const args = checked(inputSchema, input);
      await authority.resolve();
      signal.throwIfAborted();
      // The basic tools read nothing else from their context.
      const context = { authInfo: authority.agent, signal } as McpContext;
      const result = await handler(args, context);
      const structured = zStructured.safeParse(result);
      return structured.success ? structured.data.structuredContent : result;
    });
  }

  /** The check before every tool, for a tool that is the assistant's own. */
  async requireAccess(caller: AssistantCaller): Promise<void> {
    await this.authorityFor(caller).resolve();
  }

  /** Keeps the session until `tx` ends, or says that it is gone. `tx` has to hold the user. */
  holdSession(tx: Transaction, caller: AssistantCaller): Promise<boolean> {
    return this.authorityFor(caller).hasLiveSession(tx, true);
  }

  /** The operations that match the query, best first. */
  async find(caller: AssistantCaller, query: string) {
    const authority = this.authorityFor(caller);
    return this.record(TOOL_REGISTRY.find_operation.name, authority, async () => {
      const { query: words } = checked(findInput, { query });
      await authority.resolve();
      const { reads, api } = this.catalogue;
      const others = api.filter(
        ({ name, mutation }) => !this.isBasicRead(name) && (agentWritesEnabled || !mutation),
      );
      return findOperations(words, [...reads, ...others]);
    });
  }

  /** Throws an HttpException whose message is safe to show the model. */
  async call(
    caller: AssistantCaller,
    request: AssistantCall,
    signal: AbortSignal,
  ): Promise<{ result: unknown }> {
    const authority = this.authorityFor(caller);
    return this.record(TOOL_REGISTRY.call_operation.name, authority, async () => {
      // What is checked, approved and sent must stay the same if the caller edits its object.
      const { approval, ...args } = request;
      const approved = { ...approval };
      const { name, input, idempotencyKey } = checked(callInput, structuredClone(args));
      return this.operations.run({
        name,
        input,
        idempotencyKey,
        operation: this.isBasicRead(name) ? undefined : this.catalogue.published(name),
        authority,
        signal,
        async confirm(inputDigest) {
          if (approved.operation === name && approved.inputDigest === inputDigest) return;
          if (!(await caller.changesWithoutAsking())) throw new ApprovalRequired(name, inputDigest);
        },
      });
    });
  }

  /** Sources cite what a basic read returns, so it keeps that form here too. */
  private isBasicRead(name: string) {
    return this.catalogue.reads.some((read) => read.name === name);
  }

  private authorityFor(caller: AssistantCaller) {
    return new SessionAuthority(this.db, this.identity, caller);
  }

  private record<T>(tool: ToolName, { agent }: SessionAuthority, run: () => Promise<T>) {
    return this.calls.record(tool, agent, async () => {
      try {
        return await run();
      } catch (error) {
        reportMcpFailure(this.reporter, error, "tool", tool, undefined);
        if (error instanceof HttpException) throw error;
        throw new InternalServerErrorException("Internal server error");
      }
    });
  }

  private entry(name: AssistantToolName): McpToolEntry & { inputSchema: z.ZodType } {
    const entry = this.registry.tools.find((tool) => tool.name === name);
    if (!(entry?.inputSchema instanceof z.ZodType)) throw new Error(`No tool named ${name}`);
    return { ...entry, inputSchema: entry.inputSchema };
  }
}

/** The limits a connected app's arguments have to meet, which the MCP server checks for it. */
function checked<T extends z.ZodType>(schema: T, args: unknown): z.output<T> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw invalidInput(publishSchema(schema, "input"), parsed.error);
  return parsed.data;
}
