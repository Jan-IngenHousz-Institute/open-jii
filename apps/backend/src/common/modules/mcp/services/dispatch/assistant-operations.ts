import {
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from "@nestjs/common";
import type { z } from "zod";

import type { DatabaseInstance } from "@repo/database";
import { TOOL_REGISTRY } from "@repo/mcp/tool-registry";
import type { ToolName } from "@repo/mcp/tool-registry";

import { ErrorReporterService } from "../../../analytics/services/errors/error-reporter.service";
import { reportMcpFailure } from "../../../analytics/services/errors/error-reporting.filter";
import { McpIdentity } from "../auth/mcp-tokens";
import { SessionAuthority } from "../auth/session-authority";
import type { AssistantCaller } from "../auth/session-authority";
import { McpCalls } from "../calls/mcp-calls";
import { publishSchema } from "../catalogue/contract-operations";
import { findOperations, OperationCatalogue } from "../catalogue/operation-catalogue";
import { approvalNote, CHANGE_GROUPS, needsApproval, READS_FOR_CHANGES } from "./assistant-changes";
import { invalidInput } from "./operation-guidance";
import { callInput, findInput, OperationTools } from "./operation-tools";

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
 * Runs openJII operations for a researcher using the in-app assistant. The path is the one connected
 * apps use, with the researcher's web session in place of an OAuth grant.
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
  ) {}

  /** The operations this researcher may use now that match the query, best first. */
  async find(caller: AssistantCaller, query: string) {
    const authority = this.authorityFor(caller);
    return this.record(TOOL_REGISTRY.find_operation.name, authority, async () => {
      const { query: words } = checked(findInput, { query });
      const changes = (await authority.allowsChanges())
        ? this.catalogue.api.filter(({ name }) => isOffered(name))
        : [];
      return findOperations(words, [...this.catalogue.reads, ...changes]).map(
        ({ name, description, inputSchema, outputSchema }) => {
          const group = this.catalogue.published(name)?.mutation ? CHANGE_GROUPS[name] : undefined;
          const approval = approvalNote(name);
          return {
            name,
            description,
            inputSchema,
            outputSchema,
            ...(group && { change: group }),
            ...(approval && { approval }),
          };
        },
      );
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
      const approved = approval && {
        operation: approval.operation,
        inputDigest: approval.inputDigest,
      };
      const { name, input, idempotencyKey } = checked(callInput, structuredClone(args));
      const published = this.catalogue.published(name);
      const offered = isOffered(name);
      if (published?.mutation && !offered) {
        this.calls.nameOperation(name);
        await authority.resolve();
        throw new ForbiddenException();
      }
      return this.operations.run({
        name,
        input,
        idempotencyKey,
        operation: offered ? published : undefined,
        authority,
        signal,
        confirm(inputDigest) {
          if (!needsApproval(name, input)) return;
          if (approved?.operation !== name || approved.inputDigest !== inputDigest)
            throw new ApprovalRequired(name, inputDigest);
        },
      });
    });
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
        throw new InternalServerErrorException();
      }
    });
  }
}

/** The limits a connected app's arguments have to meet, which the MCP server checks for it. */
function checked<T extends z.ZodType>(schema: T, args: unknown): z.output<T> {
  const parsed = schema.safeParse(args);
  if (!parsed.success) throw invalidInput(publishSchema(schema, "input"), parsed.error);
  return parsed.data;
}

function isOffered(name: string) {
  return (
    READS_FOR_CHANGES.has(name) ||
    (Object.hasOwn(CHANGE_GROUPS, name) && CHANGE_GROUPS[name] !== "never")
  );
}
