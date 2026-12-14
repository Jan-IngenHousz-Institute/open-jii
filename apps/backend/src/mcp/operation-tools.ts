import type { AuthInfo } from "@modelcontextprotocol/server";
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { zGetRunResult, zRunResult } from "@repo/api/domains/agent-change/run-result.schema";
import type { RunResult } from "@repo/api/domains/agent-change/run-result.schema";
import { MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import {
  InternalOperationDispatch,
  OperationCancelledException,
} from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import {
  ENROLLED_OPERATIONS,
  WRITE_OPERATIONS,
  enrolledOperation,
  findOperations,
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

export interface McpChangeStore {
  begin(
    data: Omit<WriteGrant, "grantId"> & {
      operation: string;
      targetKind: WriteOperation["targetKind"];
      targetId?: string;
      beforeRevision?: string;
      idempotencyKey?: string;
      input: unknown;
    },
  ): Promise<{ replayed: false; writeId: string } | { replayed: true; response: unknown }>;
  finish(
    writeId: string,
    result:
      | {
          outcome: "succeeded";
          targetId: string;
          targetName?: string;
          afterRevision: string;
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

const savedDocument = z.object({ id: z.guid(), name: z.string(), revision: z.string() });

@Injectable()
export class OperationTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly dispatch: InternalOperationDispatch,
    private readonly calls: McpCalls,
    @Optional()
    @Inject("MCP_WRITE_GRANT")
    private readonly requireWriteGrant?: (auth: AuthInfo) => Promise<WriteGrant>,
    @Optional() @Inject("MCP_CHANGE_STORE") private readonly store?: McpChangeStore,
  ) {}

  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: McpContext) {
    await this.caller.resolve(context);
    const writes =
      this.store && this.requireWriteGrant && context.authInfo?.scopes.includes(MCP_SCOPES.write);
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
      if (error instanceof ORPCError)
        throw new HttpException("Run result unavailable.", error.status);
      throw error;
    }
  }

  @Tool({ ...TOOL_REGISTRY.save_macro, inputSchema: saveMacroInput, outputSchema: callOutput })
  saveMacro({ input }: z.infer<typeof saveMacroInput>, context: McpContext) {
    return this.call(
      { name: "id" in input ? "macros.updateMacro" : "macros.createMacro", input },
      context,
    );
  }

  @Tool({
    ...TOOL_REGISTRY.save_protocol,
    inputSchema: saveProtocolInput,
    outputSchema: callOutput,
  })
  saveProtocol({ input }: z.infer<typeof saveProtocolInput>, context: McpContext) {
    return this.call(
      { name: "id" in input ? "protocols.updateProtocol" : "protocols.createProtocol", input },
      context,
    );
  }

  @Tool({
    ...TOOL_REGISTRY.save_workbook,
    inputSchema: saveWorkbookInput,
    outputSchema: callOutput,
  })
  saveWorkbook({ input }: z.infer<typeof saveWorkbookInput>, context: McpContext) {
    return this.call(
      { name: "id" in input ? "workbooks.updateWorkbook" : "workbooks.createWorkbook", input },
      context,
    );
  }

  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async call({ name, input }: z.infer<typeof callInput>, context: McpContext) {
    // A disconnect during 2025 server setup can abort only the HTTP request.
    const signal = context.requestInfo
      ? AbortSignal.any([context.signal, context.requestInfo.signal])
      : context.signal;
    const checkCancellation = () => {
      if (signal.aborted) throw new OperationCancelledException();
    };
    checkCancellation();
    const principal = await this.caller.resolve(context);
    checkCancellation();
    const write = WRITE_OPERATIONS.find((candidate) => candidate.name === name);
    const operation = write ?? enrolledOperation(name);
    this.calls.nameOperation(operation.name);
    const caller = {
      requestId: requestIdOf(context.request),
      signal,
      operation: operation.name,
      agent: context.authInfo,
    };
    if ("requestPath" in operation) {
      const path = await operation.requestPath(input);
      checkCancellation();
      return { result: await this.dispatch.get(path, principal, caller) };
    }

    const auth = context.authInfo;
    if (!auth?.scopes.includes(MCP_SCOPES.write) || !this.requireWriteGrant || !this.store) {
      throw new ForbiddenException("Connect with openjii:write to make changes.");
    }
    const encoded = await operation.request(input);
    const fields = writeFields.parse(encoded.input);
    const grant = await this.requireWriteGrant(auth);
    if (grant.userId !== principal.id || grant.clientId !== auth.clientId)
      throw new ForbiddenException("Write grant does not match this connection.");
    checkCancellation();
    const beforeRevision = fields.expectedRevision ?? fields.expectedVersionId;
    const attempt = await this.store
      .begin({
        userId: principal.id,
        clientId: grant.clientId,
        clientName: grant.clientName,
        operation: name,
        targetKind: operation.targetKind,
        targetId: fields.id,
        beforeRevision,
        idempotencyKey: fields.idempotencyKey,
        input: encoded.input,
      })
      .catch((error: unknown) => {
        if (error instanceof ORPCError && error.code === "idempotency_conflict") {
          throw new ConflictException(
            "idempotency_conflict: Check Connected apps. This key is in use or identifies a different request.",
          );
        }
        throw error;
      });
    if (attempt.replayed) return { result: attempt.response };
    if (signal.aborted) {
      await this.store.finish(attempt.writeId, { outcome: "failed" });
      throw new OperationCancelledException();
    }
    let result: unknown;
    try {
      result = await this.dispatch.write(encoded.request, principal, caller);
    } catch (error) {
      // A transport failure can follow a committed write. Leave that key pending.
      if (
        error instanceof HttpException &&
        error.getStatus() < 500 &&
        !(error instanceof OperationCancelledException)
      ) {
        await this.store.finish(attempt.writeId, { outcome: "failed" });
      }
      throw error;
    }
    const saved = writeOutcome(name, encoded.input, result);
    await this.store.finish(attempt.writeId, { outcome: "succeeded", ...saved, response: result });
    return { result };
  }
}

function writeOutcome(operation: string, input: unknown, response: unknown) {
  if (operation === "workbooks.publishWorkbookVersion") {
    const { id, expectedRevision } = z
      .object({ id: z.guid(), expectedRevision: z.string() })
      .parse(input);
    return { targetId: id, afterRevision: expectedRevision };
  }
  if (operation === "experiments.setWorkbookVersion") {
    const { id } = z.object({ id: z.guid() }).parse(input);
    const { workbookVersionId } = z.object({ workbookVersionId: z.guid() }).parse(response);
    return { targetId: id, afterRevision: workbookVersionId };
  }
  const { id, name, revision } = savedDocument.parse(response);
  return { targetId: id, targetName: name, afterRevision: revision };
}

function requestIdOf(request: unknown): string | undefined {
  const id: unknown =
    typeof request === "object" && request !== null && "id" in request ? request.id : undefined;
  return typeof id === "string" || typeof id === "number" ? String(id) : undefined;
}
