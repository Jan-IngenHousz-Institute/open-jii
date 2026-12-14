import type { AuthInfo } from "@modelcontextprotocol/server";
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext, McpPrimitives, McpServing } from "@nestjs/mcp";
import { ORPCError } from "@orpc/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { zGetRunResult, zRunResult } from "@repo/api/domains/agent-change/run-result.schema";
import type { RunResult } from "@repo/api/domains/agent-change/run-result.schema";
import { MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { digest } from "../agent-changes/digest";
import {
  InternalOperationDispatch,
  WriteConflict,
  OperationCancelledException,
} from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import {
  ENROLLED_OPERATIONS,
  WRITE_OPERATIONS,
  enrolledOperation,
  findOperations,
  publishVersion,
  pinVersion,
  saveMacroInput,
  saveProtocolInput,
  saveWorkbookInput,
} from "./operation-catalogue";
import type { WriteOperation } from "./operation-catalogue";

const findInput = z.strictObject({
  query: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .describe("Words to search for, or an exact operation name"),
});
const findOutput = z.object({
  operations: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      tool: z.string().optional(),
      requiredScope: z.literal(MCP_SCOPES.write).optional(),
      inputSchema: z.record(z.string(), z.unknown()),
    }),
  ),
});
const callInput = z.strictObject({
  name: z.string().min(1).max(100).describe("The exact name find_operation returned"),
  input: z
    .record(z.string(), z.unknown())
    .default({})
    .describe("Input matching the schema find_operation returned"),
});
const callOutput = z.object({ result: z.unknown() });

interface WriteGrant {
  userId: string;
  clientId: string;
  clientName: string;
  grantId: string;
}

export const MCP_WRITE_GRANT = "MCP_WRITE_GRANT";
export const MCP_CHANGE_STORE = "MCP_CHANGE_STORE";

/**
 * Atomically reserve (userId, clientId, operation, idempotencyKey). A pending reservation
 * or a different canonical payload hash conflicts. Recheck target access before replay.
 * Retrying finish for the same success must leave the original receipt intact.
 */
export interface McpChangeStore {
  begin(
    data: Omit<WriteGrant, "grantId"> & {
      operation: string;
      targetKind: WriteOperation["targetKind"];
      targetId?: string;
      beforeRevision?: string;
      idempotencyKey?: string;
      requestId: string;
      requestHash: string;
    },
  ): Promise<{ replayed: false; writeId: string } | { replayed: true; response: unknown }>;
  finish(
    writeId: string,
    result:
      | {
          outcome: "succeeded";
          targetId: string | null;
          targetName?: string;
          afterRevision: string | null;
          response: unknown;
        }
      | { outcome: "failed" },
  ): Promise<void>;
  getRunResult(userId: string, input: z.infer<typeof zGetRunResult>): Promise<RunResult>;
}

const writeFields = z.object({
  id: z.guid().optional(),
  expectedRevision: z.string().optional(),
  expectedVersionId: z.guid().optional(),
  idempotencyKey: z.string().optional(),
});

const receipt = z.object({
  id: z.guid().nullable(),
  name: z.string().max(512).nullable(),
  revision: z.string().max(128).nullable(),
  outcome: z.literal("succeeded"),
});
const writeOutput = receipt.extend({ warning: z.string().optional() });

export function filterWriteTools(available: () => boolean) {
  return ({ tools }: McpPrimitives, { authInfo }: McpServing) => ({
    tools:
      available() && authInfo?.scopes.includes(MCP_SCOPES.write)
        ? tools
        : tools.filter(({ options }) => !options.scopes?.includes(MCP_SCOPES.write)),
  });
}

@Injectable()
export class OperationTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly dispatch: InternalOperationDispatch,
    private readonly calls: McpCalls,
    @Optional()
    @Inject(MCP_WRITE_GRANT)
    private readonly requireWriteGrant?: (auth: AuthInfo) => Promise<WriteGrant>,
    @Optional() @Inject(MCP_CHANGE_STORE) private readonly store?: McpChangeStore,
  ) {}

  writesEnabled() {
    return process.env.AGENT_WRITES_ENABLED === "true" && !!this.store && !!this.requireWriteGrant;
  }

  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: McpContext) {
    await this.caller.resolve(context);
    const writes = this.writesEnabled() && context.authInfo?.scopes.includes(MCP_SCOPES.write);
    return {
      operations: findOperations(
        query,
        writes ? [...ENROLLED_OPERATIONS, ...WRITE_OPERATIONS] : ENROLLED_OPERATIONS,
      ),
    };
  }

  @Tool({
    ...TOOL_REGISTRY.get_workbook_run_result,
    inputSchema: zGetRunResult,
    outputSchema: zRunResult,
  })
  async runResult(input: z.infer<typeof zGetRunResult>, context: McpContext) {
    const principal = await this.caller.resolve(context);
    if (!context.authInfo?.scopes.includes(MCP_SCOPES.read))
      throw new ForbiddenException("Reading results requires openjii:read.");
    if (!this.store) throw new ServiceUnavailableException("Run results are not available.");
    try {
      return await this.store.getRunResult(principal.id, input);
    } catch (error) {
      if (error instanceof ORPCError) throw storeException(error);
      throw error;
    }
  }

  @Tool({ ...TOOL_REGISTRY.save_macro, inputSchema: saveMacroInput, outputSchema: writeOutput })
  saveMacro({ input }: z.infer<typeof saveMacroInput>, context: McpContext) {
    return this.write(
      { name: "id" in input ? "macros.updateMacro" : "macros.createMacro", input },
      context,
    );
  }

  @Tool({
    ...TOOL_REGISTRY.save_protocol,
    inputSchema: saveProtocolInput,
    outputSchema: writeOutput,
  })
  saveProtocol({ input }: z.infer<typeof saveProtocolInput>, context: McpContext) {
    return this.write(
      { name: "id" in input ? "protocols.updateProtocol" : "protocols.createProtocol", input },
      context,
    );
  }

  @Tool({
    ...TOOL_REGISTRY.save_workbook,
    inputSchema: saveWorkbookInput,
    outputSchema: writeOutput,
  })
  saveWorkbook({ input }: z.infer<typeof saveWorkbookInput>, context: McpContext) {
    return this.write(
      { name: "id" in input ? "workbooks.updateWorkbook" : "workbooks.createWorkbook", input },
      context,
    );
  }

  @Tool({
    ...TOOL_REGISTRY.publish_workbook_version,
    inputSchema: publishVersion,
    outputSchema: writeOutput,
  })
  publish(input: z.infer<typeof publishVersion>, context: McpContext) {
    return this.write({ name: "workbooks.publishWorkbookVersion", input }, context);
  }

  @Tool({
    ...TOOL_REGISTRY.set_experiment_workbook_version,
    inputSchema: pinVersion,
    outputSchema: writeOutput,
  })
  pin(input: z.infer<typeof pinVersion>, context: McpContext) {
    return this.write({ name: "experiments.setWorkbookVersion", input }, context);
  }

  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async call({ name, input }: z.infer<typeof callInput>, context: McpContext) {
    const signal = cancellationSignal(context);
    checkReadCancellation(signal);
    const principal = await this.caller.resolve(context);
    checkReadCancellation(signal);
    const operation = enrolledOperation(name);
    this.calls.nameOperation(operation.name);
    const path = await operation.requestPath(input);
    checkReadCancellation(signal);
    return {
      result: await this.dispatch.get(path, principal, {
        requestId: requestIdOf(context.request),
        signal,
        operation: name,
        agent: context.authInfo,
      }),
    };
  }

  private async write({ name, input }: z.infer<typeof callInput>, context: McpContext) {
    const operation = WRITE_OPERATIONS.find((candidate) => candidate.name === name);
    if (!operation) throw new BadRequestException("Unknown write operation.");
    this.calls.nameOperation(name);
    try {
      return await this.save(operation, input, context);
    } catch (error) {
      if (error instanceof WriteConflict) return error.result();
      if (error instanceof ORPCError) {
        const code: unknown = error.code;
        if (code === "stale_source" || code === "idempotency_conflict")
          return new WriteConflict(code, error.data).result();
        throw storeException(error);
      }
      throw error;
    }
  }

  private async save(operation: WriteOperation, input: unknown, context: McpContext) {
    const signal = cancellationSignal(context);
    const auth = context.authInfo;
    const store = this.store;
    const check = this.requireWriteGrant;
    if (!auth?.scopes.includes(MCP_SCOPES.write) || !this.writesEnabled() || !store || !check)
      throw new ForbiddenException("Connect with openjii:write to make changes.");
    if (signal.aborted) throw new OperationCancelledException(true);
    const principal = await this.caller.resolve(context);
    const encoded = await operation.request(input);
    const fields = writeFields.parse(encoded.input);
    const verify = async (grantId?: string) => {
      const current = await check(auth);
      if (
        current.userId !== principal.id ||
        current.clientId !== auth.clientId ||
        (grantId !== undefined && current.grantId !== grantId)
      )
        throw new ForbiddenException("Write grant does not match this connection.");
      if (signal.aborted) throw new OperationCancelledException(true);
      return current;
    };
    const grant = await verify();
    const requestId = requestIdOf(context.request) ?? randomUUID();
    const attempt = await store.begin({
      userId: principal.id,
      clientId: grant.clientId,
      clientName: grant.clientName,
      operation: operation.name,
      targetKind: operation.targetKind,
      targetId: fields.id,
      beforeRevision: fields.expectedRevision ?? fields.expectedVersionId,
      idempotencyKey: fields.idempotencyKey,
      requestId,
      requestHash: digest(encoded.input),
    });
    try {
      await verify(grant.grantId);
    } catch (error) {
      if (!attempt.replayed) await store.finish(attempt.writeId, { outcome: "failed" });
      throw error;
    }
    if (attempt.replayed) return receipt.parse(attempt.response);

    let result: unknown;
    try {
      result = await this.dispatch.write(encoded.request, principal, {
        requestId,
        signal,
        operation: operation.name,
        agent: auth,
      });
    } catch (error) {
      // A transport failure can follow a committed write. Leave that key pending.
      if (
        error instanceof HttpException &&
        error.getStatus() < 500 &&
        !(error instanceof OperationCancelledException)
      )
        await store.finish(attempt.writeId, { outcome: "failed" });
      throw error;
    }
    const saved = writeOutcome(operation.name, fields, result);
    const finish = async () => store.finish(attempt.writeId, saved);
    try {
      await finish().catch(finish);
    } catch {
      return {
        ...saved.response,
        warning:
          "Saved, but activity could not be confirmed. Do not repeat this write. Read the target to verify.",
      };
    }
    return saved.response;
  }
}

function checkReadCancellation(signal: AbortSignal) {
  if (signal.aborted) throw new OperationCancelledException();
}

function cancellationSignal(context: McpContext) {
  // A disconnect during 2025 server setup can abort only the HTTP request.
  return context.requestInfo
    ? AbortSignal.any([context.signal, context.requestInfo.signal])
    : context.signal;
}

function storeException(error: { code: unknown; status: number }) {
  const code =
    error.code === "access_lost" || error.code === "rate_limited" ? error.code : "store_error";
  return new HttpException(code + ": This operation is unavailable.", error.status);
}

function writeOutcome(operation: string, fields: z.infer<typeof writeFields>, value: unknown) {
  const data = z.record(z.string(), z.unknown()).safeParse(value).data ?? {};
  const targetId = fields.id ?? z.guid().safeParse(data.id).data ?? null;
  const targetName = z.string().max(512).safeParse(data.name).data;
  let afterRevision = z.string().max(128).safeParse(data.revision).data ?? null;
  if (operation === "workbooks.publishWorkbookVersion")
    afterRevision = fields.expectedRevision ?? null;
  if (operation === "experiments.setWorkbookVersion")
    afterRevision = z.guid().safeParse(data.workbookVersionId).data ?? null;
  return {
    outcome: "succeeded" as const,
    targetId,
    targetName,
    afterRevision,
    response: {
      id: targetId,
      name: targetName ?? null,
      revision: afterRevision,
      outcome: "succeeded" as const,
    },
  };
}

function requestIdOf(request: unknown): string | undefined {
  const id: unknown =
    typeof request === "object" && request !== null && "id" in request ? request.id : undefined;
  return (typeof id === "string" && id.length > 0) || typeof id === "number"
    ? String(id)
    : undefined;
}
