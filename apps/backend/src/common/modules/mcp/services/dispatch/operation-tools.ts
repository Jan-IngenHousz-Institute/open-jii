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
import { STATUS_CODES } from "node:http";
import { z } from "zod";

import { zIdempotencyKey } from "@repo/api/shared/revision";
import { API_READ, MCP_SCOPES, TOOL_REGISTRY } from "@repo/mcp/tool-registry";

import { errorStatus } from "../../../../utils/openapi-compat";
import { apiGrant } from "../auth/api-grant";
import { McpIdentity } from "../auth/mcp-tokens";
import { McpCalls } from "../calls/mcp-calls";
import { OperationCatalogue } from "../catalogue/operation-catalogue";
import type { PublishedOperation } from "../catalogue/published-api";
import type { WriteOutcome } from "../catalogue/write-receipt";
import { digest } from "./digest";
import {
  ConfirmedWriteFailure,
  GuardRefusal,
  UnconfirmedWrite,
  InternalOperationDispatch,
  NativeReadRefusal,
  ReportedOperationFailure,
  DeclaredRefusal,
  WriteConflict,
  OperationCancelledException,
} from "./internal-operation-dispatch";
import type { OperationCall } from "./internal-operation-dispatch";
import { OperationGuidance, readRecovery } from "./operation-guidance";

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
      outputSchema: z.record(z.string(), z.unknown()),
    }),
  ),
});
const callInput = z.strictObject({
  idempotencyKey: zIdempotencyKey
    .optional()
    .describe(
      "Optional key for a change. Reusing the key prevents duplicate dispatch. Check the original outcome in Connected apps.",
    ),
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
  grantVersion: number;
  writePolicyVersion: number;
}

export const MCP_CHANGE_STORE = "MCP_CHANGE_STORE";

/**
 * Atomically reserve (userId, clientId, operation, idempotencyKey). A pending reservation
 * or a finished change with the same key conflicts. No private response is replayed.
 */
export interface McpChangeStore {
  begin(
    data: WriteGrant & {
      operation: string;
      idempotencyKey?: string;
      requestId: string;
      requestHash: string;
    },
    signal?: AbortSignal,
  ): Promise<{ writeId: string }>;
  finish(
    writeId: string,
    result: { outcome: "succeeded" | "partial" } | { outcome: "failed"; notSent?: true },
  ): Promise<void>;
}

@Injectable()
export class OperationTools {
  constructor(
    private readonly caller: McpIdentity,
    private readonly operations: OperationCatalogue,
    private readonly dispatch: InternalOperationDispatch,
    private readonly calls: McpCalls,
    @Optional() @Inject(MCP_CHANGE_STORE) private readonly store?: McpChangeStore,
  ) {}
  get catalogue() {
    return this.operations.reads;
  }

  @Tool({ ...TOOL_REGISTRY.find_operation, inputSchema: findInput, outputSchema: findOutput })
  async find({ query }: z.infer<typeof findInput>, context: McpContext) {
    if (context.authInfo?.scopes.includes(API_READ)) {
      const principal = await this.caller.resolve(context);
      const grant = await apiGrant(context.authInfo, context.signal);
      if (grant.userId !== principal.id) throw new ForbiddenException();
      return {
        operations: this.operations.find(query, grant),
      };
    }
    await this.caller.resolve(context);
    return { operations: this.operations.find(query) };
  }

  @Tool({ ...TOOL_REGISTRY.call_operation, inputSchema: callInput, outputSchema: callOutput })
  async callOperation(args: z.infer<typeof callInput>, context: McpContext) {
    try {
      return await this.call(args, context);
    } catch (error) {
      if (error instanceof WriteConflict && error.currentRevision) return error.result();
      throw error;
    }
  }

  async call({ name, input, idempotencyKey }: z.infer<typeof callInput>, context: McpContext) {
    const auth = context.authInfo;
    const api = auth?.scopes.includes(API_READ);
    const operation = api ? this.operations.published(name) : undefined;
    if (api && !operation) throw new ForbiddenException();
    if (idempotencyKey !== undefined && !operation?.mutation) throw new BadRequestException();
    const deadline = AbortSignal.timeout(this.dispatch.timeoutMs);
    const signal = AbortSignal.any([cancellationSignal(context), deadline]);
    const stopped = () => {
      if (!deadline.aborted) return new OperationCancelledException(operation?.mutation);
      return new GatewayTimeoutException(
        operation?.mutation
          ? "Write outcome unknown. Check Connected apps before retrying."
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
      const action =
        operation && auth
          ? this.published(operation, input, context, auth, signal, idempotencyKey)
          : this.read(name, input, context, signal);
      return await Promise.race([action, aborted]);
    } catch (error) {
      if (error instanceof ORPCError) {
        if (error.code === "idempotency_conflict")
          throw new WriteConflict("idempotency_conflict", undefined);
        throw storeException(error);
      }
      throw error;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }

  private async published(
    operation: PublishedOperation,
    input: Record<string, unknown>,
    context: McpContext,
    auth: AuthInfo,
    signal: AbortSignal,
    idempotencyKey?: string,
  ) {
    const { name } = operation;
    this.calls.nameOperation(name);
    const principal = await this.caller.resolve(context);
    const verify = async () => {
      const grant = await apiGrant(auth, signal);
      if (principal.id !== grant.userId || (operation.mutation && !grant.write))
        throw new ForbiddenException();
      return grant;
    };
    const grant = await verify();
    const request = await operation.encode(input);
    const metadata: { status?: number; headers?: Record<string, unknown> } = {};
    const caller: OperationCall = {
      onSuccess(status, received) {
        if (operation.status !== status) throw new BadGatewayException();
        const direct = context.name !== TOOL_REGISTRY.call_operation.name;
        if (direct) metadata.status = status;
        if (operation.headers) {
          // Parse only explicitly typed response fields. Never expose the transport headers.
          const declared = Object.fromEntries(
            Object.keys(operation.headers.shape).map((key) => [key, received[key.toLowerCase()]]),
          );
          const parsed = operation.headers.safeParse(declared);
          if (!parsed.success) throw new BadGatewayException();
          if (direct) metadata.headers = parsed.data;
        }
      },
      signal,
      operation: name,
      agent: auth,
      requestId: requestIdOf(context.request),
    };
    if (!operation.mutation) {
      const result = await this.dispatch
        .execute(request, principal, caller, "read")
        .catch(readFailure);
      if (!operation.acceptsResult(result)) throw new BadGatewayException();
      return { result, ...metadata };
    }
    const store = this.store;
    if (!store) throw new ForbiddenException();
    const requestId = randomUUID();
    const attempt = await store.begin(
      {
        ...grant,
        operation: name,
        requestId,
        requestHash: hashInput(input),
        idempotencyKey,
      },
      signal,
    );

    const progress: { sent: boolean; outcome?: WriteOutcome } = { sent: false };
    const record = async (outcome: WriteOutcome) => {
      try {
        await store.finish(attempt.writeId, { outcome });
      } catch {
        if (outcome === "succeeded") throw new ConfirmedWriteFailure();
        throw new UnconfirmedWrite(502);
      }
    };
    try {
      await verify();
      const result = await this.dispatch.execute(
        request,
        principal,
        {
          ...caller,
          requestId,
          onSend: () => {
            progress.sent = true;
          },
          onWriteConfirmed: () => {
            if (!operation.receipt) progress.outcome = "succeeded";
          },
        },
        "write",
      );
      if (!operation.acceptsResult(result)) throw new ConfirmedWriteFailure();
      progress.outcome = operation.receipt ? operation.receipt(result, input) : "succeeded";
      if (!progress.outcome) throw new UnconfirmedWrite(502);
      return { result, ...metadata };
    } catch (error) {
      if (!progress.sent) await store.finish(attempt.writeId, { outcome: "failed", notSent: true });
      else if (
        error instanceof WriteConflict ||
        error instanceof DeclaredRefusal ||
        error instanceof GuardRefusal
      )
        progress.outcome = "failed";
      // An execution receipt needs the validated result. A 2xx alone only confirms delivery.
      if (operation.receipt && error instanceof ConfirmedWriteFailure)
        throw new UnconfirmedWrite(error.getStatus());
      if (progress.sent && !(error instanceof HttpException)) throw new UnconfirmedWrite(502);
      throw error;
    } finally {
      if (progress.outcome) await record(progress.outcome);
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
    const operation = this.operations.read(name);
    this.calls.nameOperation(operation.name);
    return {
      result: await this.operations.send(operation, input, principal, caller).catch(readFailure),
    };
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

function storeException(error: { code: unknown }) {
  const code = error.code === "access_lost" ? error.code : "store_error";
  return new HttpException(code + ": This operation is unavailable.", errorStatus(error));
}

function requestIdOf(request: unknown): string | undefined {
  const id: unknown =
    typeof request === "object" && request !== null && "id" in request ? request.id : undefined;
  return (typeof id === "string" && id.length > 0) || typeof id === "number"
    ? String(id)
    : undefined;
}

// Nest sends HttpException messages verbatim for call_operation. Preserve the
// legacy route's own refusals and only locally authored recovery instructions.
function readFailure(error: unknown): never {
  if (
    !(error instanceof HttpException) ||
    error instanceof OperationGuidance ||
    error instanceof NativeReadRefusal ||
    error instanceof OperationCancelledException ||
    error instanceof DeclaredRefusal
  )
    throw error;
  if (error instanceof ReportedOperationFailure) throw new ReportedOperationFailure();
  const status = error.getStatus();
  throw new HttpException(readRecovery(status) ?? STATUS_CODES[status] ?? "Read failed", status);
}
