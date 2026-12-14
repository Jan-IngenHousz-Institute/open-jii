import type { AuthInfo } from "@modelcontextprotocol/server";
import {
  BadRequestException,
  GatewayTimeoutException,
  BadGatewayException,
  ForbiddenException,
  HttpException,
  Inject,
  Injectable,
  Optional,
} from "@nestjs/common";
import { Tool } from "@nestjs/mcp";
import type { McpContext } from "@nestjs/mcp";
import { ORPCError } from "@orpc/server";
import { randomUUID } from "node:crypto";
import { z } from "zod";

import type { zGetRunResult } from "@repo/api/domains/agent-change/run-result.schema";
import type { RunResult } from "@repo/api/domains/agent-change/run-result.schema";
import { zSharingResourceType } from "@repo/api/domains/sharing/sharing.schema";
import { zIdempotencyKey } from "@repo/api/shared/revision";
import { MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { digest } from "../agent-changes/digest";
import {
  InternalOperationDispatch,
  ConfirmedWriteFailure,
  WriteConflict,
  OperationCancelledException,
} from "./internal-operation-dispatch";
import { McpCaller } from "./mcp-caller";
import { McpCalls } from "./mcp-calls";
import {
  ENROLLED_OPERATIONS,
  EXTENDED_WRITES,
  WRITE_OPERATIONS,
  enrolledOperation,
  findOperations,
  READ_POSTS,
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
  idempotencyKey: zIdempotencyKey
    .optional()
    .describe(
      "Required for creates, additions, export requests and publication. Reuse only on identical retries.",
    ),
  name: z.string().min(1).max(100).describe("The exact name find_operation returned"),
  input: z
    .record(z.string(), z.unknown())
    .default({})
    .describe("Input matching the schema find_operation returned"),
});
const callOutput = z
  .strictObject({
    result: z.unknown().optional(),
    code: z.enum(["stale_source", "idempotency_conflict"]).optional(),
    currentRevision: z.string().optional(),
  })
  .meta({ oneOf: [{ required: ["result"] }, { required: ["code"] }] });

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
 * Retrying finish for the same success must leave the original response intact.
 */
export interface McpChangeStore {
  begin(
    data: Omit<WriteGrant, "grantId"> & {
      operation: string;
      targetKind: WriteOperation["targetKind"];
      replayAction?: WriteOperation["replayAction"];
      targetId?: string;
      beforeRevision?: string;
      idempotencyKey?: string;
      requestId: string;
      requestHash: string;
    },
    signal?: AbortSignal,
  ): Promise<{ replayed: false; writeId: string } | { replayed: true; response: unknown }>;
  finish(
    writeId: string,
    result:
      | {
          outcome: "succeeded";
          targetId: string | null;
          afterRevision: string | null;
          response: unknown;
        }
      | { outcome: "failed" },
  ): Promise<void>;
  getRunResult(userId: string, input: z.infer<typeof zGetRunResult>): Promise<RunResult>;
}

const writeFields = z.object({
  id: z.guid().optional(),
  resourceId: z.guid().optional(),
  resourceType: z.union([zSharingResourceType, z.literal("platform")]).optional(),
  expectedRevision: z.string().optional(),
  expectedVersionId: z.guid().optional(),
});

@Injectable()
export class OperationTools {
  constructor(
    private readonly caller: McpCaller,
    private readonly dispatch: InternalOperationDispatch,
    private readonly calls: McpCalls,
    @Optional()
    @Inject(MCP_WRITE_GRANT)
    private readonly requireWriteGrant?: (
      auth: AuthInfo,
      signal?: AbortSignal,
    ) => Promise<WriteGrant>,
    @Optional() @Inject(MCP_CHANGE_STORE) private readonly store?: McpChangeStore,
  ) {}

  private writesEnabled() {
    return process.env.AGENT_WRITES_ENABLED === "true" && !!this.store && !!this.requireWriteGrant;
  }

  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: McpContext) {
    await this.caller.resolve(context);
    const writes = this.writesEnabled() && context.authInfo?.scopes.includes(MCP_SCOPES.write);
    const reads = [...ENROLLED_OPERATIONS, ...READ_POSTS];
    return {
      operations: findOperations(query, writes ? [...reads, ...WRITE_OPERATIONS] : reads),
    };
  }

  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async call({ name, input, idempotencyKey }: z.infer<typeof callInput>, context: McpContext) {
    const write = WRITE_OPERATIONS.find((candidate) => candidate.name === name);
    if (write?.keyed && !idempotencyKey)
      throw new BadRequestException(`Supply idempotencyKey for ${name}.`);
    if (!write?.keyed && idempotencyKey !== undefined)
      throw new BadRequestException(`${name} does not accept idempotencyKey.`);
    if ("idempotencyKey" in input)
      throw new BadRequestException("Pass idempotencyKey beside input.");
    const deadline = AbortSignal.timeout(this.dispatch.timeoutMs);
    const signal = AbortSignal.any([cancellationSignal(context), deadline]);
    let committed = false;
    const onWriteConfirmed = () => {
      committed = true;
    };
    const stopped = () => {
      if (committed) return new ConfirmedWriteFailure();
      if (!deadline.aborted) return new OperationCancelledException(!!write);
      return new GatewayTimeoutException(
        write
          ? "Write outcome unknown. Check Connected apps before retrying. Narrow the request."
          : "The read timed out. Narrow the request and try again.",
      );
    };
    if (signal.aborted) throw stopped();
    let cancel!: () => void;
    const aborted = new Promise<never>((_, reject) => {
      cancel = () => reject(stopped());
      signal.addEventListener("abort", cancel, { once: true });
    });
    try {
      const action = write
        ? this.write(write, input, context, signal, onWriteConfirmed, idempotencyKey)
        : this.read(name, input, context, signal);
      return await Promise.race([action, aborted]);
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  private async read(
    name: string,
    input: Record<string, unknown>,
    context: McpContext,
    signal: AbortSignal,
  ) {
    checkCancellation(signal);
    const principal = await this.caller.resolve(context);
    checkCancellation(signal);
    const caller = {
      requestId: requestIdOf(context.request),
      signal,
      operation: name,
      agent: context.authInfo,
    };
    const post = READ_POSTS.find((candidate) => candidate.name === name);
    if (post) {
      this.calls.nameOperation(post.name);
      return { result: await this.dispatch.readPost(post.request(input), principal, caller) };
    }
    const operation = enrolledOperation(name);
    this.calls.nameOperation(operation.name);
    const path = await operation.requestPath(input);
    checkCancellation(signal);
    return { result: await this.dispatch.get(path, principal, caller) };
  }

  private async write(
    operation: WriteOperation,
    input: unknown,
    context: McpContext,
    signal: AbortSignal,
    onWriteConfirmed: () => void,
    idempotencyKey?: string,
  ) {
    this.calls.nameOperation(operation.name);
    try {
      return {
        result: await this.save(
          operation,
          input,
          context,
          signal,
          onWriteConfirmed,
          idempotencyKey,
        ),
      };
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

  private async save(
    operation: WriteOperation,
    input: unknown,
    context: McpContext,
    signal: AbortSignal,
    onWriteConfirmed: () => void,
    idempotencyKey?: string,
  ) {
    const auth = context.authInfo;
    const store = this.store;
    const check = this.requireWriteGrant;
    if (!auth?.scopes.includes(MCP_SCOPES.write) || !this.writesEnabled() || !store || !check)
      throw new ForbiddenException("Connect with openjii:write to make changes.");
    checkCancellation(signal, true);
    const principal = await this.caller.resolve(context);
    const encoded = await operation.request(input);
    const fields = writeFields.parse(encoded.input);
    const requestHash = hashInput(encoded.input);
    const verify = async (grantId?: string) => {
      checkCancellation(signal, true);
      const current = await check(auth, signal);
      if (
        current.userId !== principal.id ||
        current.clientId !== auth.clientId ||
        (grantId !== undefined && current.grantId !== grantId)
      )
        throw new ForbiddenException("Write grant does not match this connection.");
      checkCancellation(signal, true);
      return current;
    };
    const grant = await verify();
    const requestId = randomUUID();
    const attempt = await store.begin(
      {
        userId: principal.id,
        clientId: grant.clientId,
        clientName: grant.clientName,
        operation: operation.name,
        // The invitation route checks access against the experiment for both invitation types.
        targetKind:
          fields.resourceType === "platform"
            ? "experiment"
            : (fields.resourceType ?? operation.targetKind),
        replayAction: operation.replayAction,
        targetId: fields.id ?? fields.resourceId,
        beforeRevision: fields.expectedRevision ?? fields.expectedVersionId,
        idempotencyKey,
        requestId,
        requestHash,
      },
      signal,
    );
    try {
      await verify(grant.grantId);
    } catch (error) {
      if (!attempt.replayed) await store.finish(attempt.writeId, { outcome: "failed" });
      throw error;
    }
    if (attempt.replayed) return this.dispatch.checkReplay(attempt.response);

    const progress = { sent: false };
    let result: unknown = null;
    let unavailable: ConfirmedWriteFailure | undefined;
    try {
      result = await this.dispatch.write(encoded.request, principal, {
        requestId,
        signal,
        onSend: () => {
          progress.sent = true;
        },
        onWriteConfirmed,
        operation: operation.name,
        agent: auth,
      });
    } catch (error) {
      if (error instanceof ConfirmedWriteFailure) unavailable = error;
      else {
        // A transport failure can follow a committed write. Leave that key pending.
        if (
          !progress.sent ||
          (error instanceof HttpException &&
            error.getStatus() < 500 &&
            !(error instanceof OperationCancelledException))
        )
          await store.finish(attempt.writeId, { outcome: "failed" });
        throw error;
      }
    }
    const saved = writeOutcome(operation, fields, result);
    const finish = async () => store.finish(attempt.writeId, saved);
    try {
      await finish().catch(finish);
    } catch {
      throw new BadGatewayException(
        "Saved, but activity could not be confirmed. Do not repeat this write. Read the target to verify.",
      );
    }
    if (unavailable) throw unavailable;
    return result;
  }
}

function hashInput(input: unknown) {
  try {
    return digest(input);
  } catch (error) {
    if (error instanceof ORPCError && error.code === "BAD_REQUEST")
      throw new BadRequestException(error.message);
    throw error;
  }
}

function checkCancellation(signal: AbortSignal, write = false) {
  if (signal.aborted) throw new OperationCancelledException(write);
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

function writeOutcome(write: WriteOperation, fields: z.infer<typeof writeFields>, value: unknown) {
  const data = z.record(z.string(), z.unknown()).safeParse(value).data ?? {};
  const operation = write.name;
  const returnedId = operation === "experiments.redeemJoinCode" ? data.experimentId : data.id;
  const targetId = fields.id ?? fields.resourceId ?? z.guid().safeParse(returnedId).data ?? null;
  let afterRevision = EXTENDED_WRITES.includes(write)
    ? null
    : (z.string().max(128).safeParse(data.revision).data ?? null);
  if (operation === "workbooks.publishWorkbookVersion")
    afterRevision = fields.expectedRevision ?? null;
  if (operation === "experiments.setWorkbookVersion")
    afterRevision = z.guid().safeParse(data.workbookVersionId).data ?? null;
  return {
    outcome: "succeeded" as const,
    targetId,
    afterRevision,
    response: value,
  };
}

function requestIdOf(request: unknown): string | undefined {
  const id: unknown =
    typeof request === "object" && request !== null && "id" in request ? request.id : undefined;
  return (typeof id === "string" && id.length > 0) || typeof id === "number"
    ? String(id)
    : undefined;
}
