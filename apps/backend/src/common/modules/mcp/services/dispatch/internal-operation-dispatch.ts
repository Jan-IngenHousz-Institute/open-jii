import type { AuthInfo } from "@modelcontextprotocol/server";
import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  Inject,
  Injectable,
  Optional,
  PayloadTooLargeException,
} from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { Agent, createServer, request, Server, STATUS_CODES } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { addAbortSignal } from "node:stream";
import { z } from "zod";

import { staleListCursorError } from "@repo/api/shared/errors";
import { zRowRevision } from "@repo/api/shared/revision";

import { runAsAgent } from "../../../../config/agent-requests";
import type { BridgedRequest } from "../../../../config/agent-requests";
import { bindOperationPrincipal } from "../auth/operation-principal";
import type { OperationPrincipal } from "../auth/operation-principal";
import { OperationGuidance } from "./operation-guidance";

/** How long one operation may run inside the backend, answer included. */
export const OPERATION_TIMEOUT_MS = 10_000;
/** The largest answer one operation may return. */
export const MAX_OPERATION_RESPONSE_BYTES = 1024 * 1024;

export interface OperationLimits {
  timeoutMs: number;
  maxResponseBytes: number;
}
export const OPERATION_LIMITS = Symbol("operation-limits");
export const OPERATION_CANCELLED_STATUS = 499;

export class GuardRefusal extends HttpException {}

export class UnconfirmedWrite extends HttpException {
  constructor(status: number) {
    super(
      `${STATUS_CODES[status] ?? "Request refused"}. Write outcome unknown. Check Connected apps and read the target before retrying. Do not repeat an uncertain change.`,
      status,
    );
  }
}

export class ConfirmedWriteFailure extends HttpException {
  constructor(tooLarge = false) {
    super(
      tooLarge
        ? "Saved. The answer is larger than 1 MiB. Narrow the request when reading the result. Do not repeat this write."
        : "Saved, but the answer is unavailable. Read the item again. Narrow the request. Do not repeat this write.",
      tooLarge ? 413 : 502,
    );
  }
}

/** Only a matched REST route's own 4xx refusal is part of the legacy read contract. */
export class NativeReadRefusal extends HttpException {}

export class OperationCancelledException extends HttpException {
  constructor(write = false) {
    super(
      write
        ? "Write outcome unknown. Check Connected apps before retrying."
        : "The read was cancelled.",
      OPERATION_CANCELLED_STATUS,
    );
  }
}

/** Only the gateway wrapper for a failure the inner HTTP pipeline already reported. */
export class ReportedOperationFailure extends BadGatewayException {}

/** What a read carries from the MCP call that runs it. */
export interface OperationCall {
  onSend?: () => void;
  onWriteConfirmed?: () => void;
  onSuccess?: (status: number, headers: IncomingMessage["headers"]) => void;
  /** The MCP request's log id, which the read's own log lines then carry. */
  requestId?: string;
  /** The MCP call's: when the caller leaves, the read is abandoned as a browser's would be. */
  signal?: AbortSignal;
  /** The enrolled read's name, which its log lines show instead of its path and query. */
  operation?: string;
  /** The agent's verified token, which puts the read's log lines under the agent logging policy. */
  agent?: AuthInfo;
}

interface PendingOperation extends OperationCall {
  method: string;
  path: string;
  principal: OperationPrincipal;
  bridge?: BridgedRequest;
}

const LOOPBACK_HOST = "127.0.0.1";
const DISPATCH_HEADER = "x-openjii-operation-dispatch";
type DeclaredErrors = ReadonlyMap<string, { status: number; message?: string; data?: z.ZodType }>;
const errorBody = z.object({
  defined: z.boolean().optional(),
  message: z.string().min(1),
  code: z.string().optional(),
  data: z.unknown().optional(),
  currentRevision: z.string().optional(),
});

export class DeclaredRefusal extends HttpException {
  constructor(
    readonly code: string,
    status: number,
    guidance?: string,
  ) {
    super(guidance ? code + ": " + guidance : code, status);
  }
}

export class WriteConflict extends HttpException {
  readonly currentRevision?: string;
  constructor(
    readonly code: "stale_source" | "idempotency_conflict",
    details: unknown,
  ) {
    super(
      code +
        (code === "stale_source"
          ? ": Refresh the changed resource and reapply the edit."
          : ": Check Connected apps. Check the target before retrying. This key is in use or identifies a different request. Do not repeat completed items."),
      409,
    );
    if (code === "stale_source") {
      this.currentRevision = z
        .object({ currentRevision: zRowRevision.max(128) })
        .safeParse(details).data?.currentRevision;
    }
  }
  result() {
    const { currentRevision } = this;
    const text = currentRevision
      ? this.message + " currentRevision: " + currentRevision
      : this.message;
    return {
      isError: true,
      content: [{ type: "text", text }],
      structuredContent: { code: this.code, ...(currentRevision && { currentRevision }) },
    };
  }
}
const NO_ANSWER = "The read did not return an answer this tool can pass on.";

/**
 * Runs an enrolled operation through the backend's own HTTP pipeline as one researcher, so the global
 * session guard, the route's `CanAccess` rule and its handler run exactly as they do for the web.
 *
 * The operation is sent to a listener on the loopback address with a one-use value bound to the
 * researcher, method and exact path. The receiver ties the researcher to that request object and hands
 * it to the main listener; the session guard reads the researcher from there. No token, cookie or
 * key is forwarded.
 */
@Injectable()
export class InternalOperationDispatch implements OnApplicationShutdown {
  protected readonly pending = new Map<string, PendingOperation>();
  private readonly agent = new Agent({ keepAlive: true });
  private readonly server = createServer((req, res) => this.receive(req, res));
  private readonly limits: OperationLimits;
  private listener?: Promise<number>;
  // The listener opens during the first read, and its connections would inherit that call's
  // context, the agent included. It opens in the context the dispatch was built in instead.
  private readonly outsideAnyCall = AsyncLocalStorage.snapshot();

  constructor(
    private readonly adapter: HttpAdapterHost,
    @Optional() @Inject(OPERATION_LIMITS) limits?: OperationLimits,
  ) {
    this.limits = limits ?? {
      timeoutMs: OPERATION_TIMEOUT_MS,
      maxResponseBytes: MAX_OPERATION_RESPONSE_BYTES,
    };
  }

  get timeoutMs() {
    return this.limits.timeoutMs;
  }

  async get(
    path: string,
    principal: OperationPrincipal,
    caller: OperationCall = {},
  ): Promise<unknown> {
    return this.execute({ method: "GET", path }, principal, caller, "read");
  }

  async execute(
    request: {
      method: string;
      path: string;
      body?: string;
      noContent?: boolean;
      errors?: DeclaredErrors;
    },
    principal: OperationPrincipal,
    caller: OperationCall,
    access: "read" | "write",
  ): Promise<unknown> {
    const { method, path, body } = request;
    const port = await (this.listener ??= this.listen());
    const nonce = randomBytes(32).toString("base64url");
    const deadline = AbortSignal.timeout(this.limits.timeoutMs);
    const signal = caller.signal ? AbortSignal.any([deadline, caller.signal]) : deadline;
    const dispatch: PendingOperation = { ...caller, method, path, principal };
    this.pending.set(nonce, dispatch);
    try {
      signal.throwIfAborted();
      caller.onSend?.();
      const response = await this.send({ port, method, path, body, nonce, signal });
      const status = response.statusCode ?? 500;
      if (status >= 200 && status < 300) {
        if (access === "write") caller.onWriteConfirmed?.();
        try {
          caller.onSuccess?.(status, response.headers);
        } catch (error) {
          response.destroy();
          if (access === "write") throw new ConfirmedWriteFailure();
          throw error;
        }
      }
      if (request.noContent && status === 204) {
        response.resume();
        return null;
      }
      return await this.readResponse(
        addAbortSignal(signal, response),
        dispatch.bridge,
        method,
        access,
        request.errors,
      );
    } catch (error) {
      if (signal.aborted && (error === signal.reason || abortCauseIs(error, signal.reason))) {
        if (deadline.aborted && signal.reason === deadline.reason) {
          if (access === "write")
            throw new GatewayTimeoutException(
              "Write outcome unknown. Check Connected apps before retrying.",
            );
          throw new GatewayTimeoutException(
            `The read took longer than ${this.limits.timeoutMs / 1000} seconds. Narrow the request, ` +
              "for example with a search term or a page, and try again.",
          );
        }
        throw new OperationCancelledException(access === "write");
      }
      throw error;
    } finally {
      this.pending.delete(nonce);
    }
  }

  /** The loopback listener's address, once the first read has opened it. */
  address(): AddressInfo | null {
    const address = this.server.address();
    return address && typeof address === "object" ? address : null;
  }

  onApplicationShutdown() {
    this.agent.destroy();
    if (this.server.listening) {
      this.server.closeAllConnections();
      this.server.close();
    }
  }

  protected send(call: {
    port: number;
    path: string;
    nonce: string;
    signal: AbortSignal;
    method?: string;
    body?: string;
  }): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      request(
        {
          host: LOOPBACK_HOST,
          port: call.port,
          path: call.path,
          method: call.method ?? "GET",
          headers: {
            [DISPATCH_HEADER]: call.nonce,
            ...(call.body !== undefined
              ? {
                  "content-type": "application/json",
                  "content-length": Buffer.byteLength(call.body),
                }
              : {}),
          },
          agent: this.agent,
          signal: call.signal,
        },
        resolve,
      )
        .on("error", reject)
        .end(call.body);
    });
  }

  private listen(): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      this.outsideAnyCall(() =>
        this.server.once("error", reject).listen(0, LOOPBACK_HOST, () => {
          this.server.off("error", reject);
          this.server.unref();
          const address = this.address();
          if (address) resolve(address.port);
          else reject(new Error("The operation listener did not bind."));
        }),
      );
    }).catch((error: unknown) => {
      this.listener = undefined;
      throw error;
    });
  }

  private receive(req: IncomingMessage, res: ServerResponse) {
    const nonce = req.headers[DISPATCH_HEADER];
    const dispatch = typeof nonce === "string" ? this.pending.get(nonce) : undefined;
    if (typeof nonce === "string") this.pending.delete(nonce);
    if (!dispatch || req.method !== dispatch.method || req.url !== dispatch.path) {
      res.writeHead(401).end();
      return;
    }

    delete req.headers[DISPATCH_HEADER];
    bindOperationPrincipal(req, dispatch.principal, dispatch.operation);
    // pino-http keeps an id already on the request instead of generating one.
    if (dispatch.requestId !== undefined) Object.assign(req, { id: dispatch.requestId });
    const api: unknown = this.adapter.httpAdapter.getHttpServer();
    if (!(api instanceof Server)) {
      res.writeHead(500).end();
      return;
    }
    // The receiver runs in the loopback connection's context, not the MCP request's, so the agent's
    // logging policy is set again for every line the read writes.
    const emit = () => api.emit("request", req, res);
    dispatch.bridge = { request: req };
    if (!(dispatch.agent ? runAsAgent(dispatch.agent, emit, dispatch.bridge) : emit())) {
      res.writeHead(500).end();
    }
  }

  private async readResponse(
    response: IncomingMessage,
    bridge: BridgedRequest | undefined,
    method: string,
    access: "read" | "write",
    errors?: DeclaredErrors,
  ): Promise<unknown> {
    const status = response.statusCode ?? 500;
    if (
      access === "write" &&
      bridge?.guardRefused &&
      (status === 401 || status === 403 || status === 404)
    ) {
      response.resume();
      throw new GuardRefusal(STATUS_CODES[status] ?? "Forbidden", status);
    }
    const committed = access === "write" && status >= 200 && status < 300;
    try {
      return await this.boundedResponse(response, bridge, method, access, errors);
    } catch (error) {
      // The caller decides whether the HTTP acknowledgement alone proves success.
      if (committed) throw new ConfirmedWriteFailure(error instanceof PayloadTooLargeException);
      throw error;
    }
  }

  private async boundedResponse(
    response: IncomingMessage,
    bridge: BridgedRequest | undefined,
    method: string,
    access: "read" | "write",
    errors?: DeclaredErrors,
  ): Promise<unknown> {
    const status = response.statusCode ?? 500;
    const tooLarge = () => {
      response.destroy();
      if (access === "write" && status >= 400)
        return new BadGatewayException(
          "Write response too large. Narrow the request. Check Connected apps before retrying.",
        );
      return new PayloadTooLargeException(
        `The read's answer is larger than ${this.limits.maxResponseBytes / (1024 * 1024)} MiB. ` +
          "Narrow the request, for example with a search term, a page or a smaller pageSize, " +
          "and try again.",
      );
    };
    if (Number(response.headers["content-length"]) > this.limits.maxResponseBytes) {
      throw tooLarge();
    }
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      bytes += buffer.length;
      if (bytes > this.limits.maxResponseBytes) throw tooLarge();
      chunks.push(buffer);
    }

    const body = response.headers["content-type"]?.startsWith("application/json")
      ? parseJson(Buffer.concat(chunks).toString("utf8"))
      : undefined;
    if (status >= 200 && status < 300 && body !== undefined) return body;
    const refusal = errorBody.safeParse(body);
    // Only a route's own refusal is passed on: a server error's text and Nest's answer for a path
    // no route serves, which echoes the path, stay inside.
    const unmatched =
      status === 404 && refusal.success && refusal.data.message.startsWith(`Cannot ${method} /`);
    if (status >= 400 && status < 500 && refusal.success && !unmatched) {
      if (
        access === "write" &&
        status === 409 &&
        refusal.data.code &&
        errors?.get(refusal.data.code)?.status === status &&
        (refusal.data.code === "stale_source" || refusal.data.code === "idempotency_conflict")
      )
        throw new WriteConflict(refusal.data.code, refusal.data.data ?? refusal.data);
      // For the published API, pass only contract-declared codes at the matching
      // HTTP status. Neither arbitrary exception text nor provider data is safe.
      if (errors) {
        const { code } = refusal.data;
        const declared = code ? errors.get(code) : undefined;
        if (code && declared?.status === status && refusal.data.defined === true) {
          const details = declared.data?.safeParse(refusal.data.data);
          if (!details || details.success) {
            let guidance = declared.message;
            if (code === "missing_workbook_source") {
              const source = z
                .object({
                  kind: z.enum(["protocol", "macro"]),
                  cellNumber: z.number().int().positive(),
                  referenceId: z.guid(),
                })
                .safeParse(details?.data);
              if (source.success)
                guidance =
                  "Missing " +
                  source.data.kind +
                  " " +
                  source.data.referenceId +
                  " in cell " +
                  source.data.cellNumber +
                  ". " +
                  (guidance ?? "");
            }
            throw new DeclaredRefusal(code, status, guidance);
          }
        }
        if (access === "write") throw new UnconfirmedWrite(status);
        throw new HttpException(STATUS_CODES[status] ?? "Request refused", status);
      }
      if (
        access === "read" &&
        status === 409 &&
        refusal.data.defined === true &&
        refusal.data.code === "CONFLICT" &&
        staleListCursorError.CONFLICT.data.safeParse(refusal.data.data).success
      ) {
        throw new OperationGuidance(status, staleListCursorError.CONFLICT.message);
      }
      throw new NativeReadRefusal(refusal.data.message, status);
    }
    const noAnswer =
      access === "read"
        ? NO_ANSWER
        : "Write outcome unknown. Check Connected apps before retrying.";
    if (status >= 500 && bridge?.reportedStatus === status) {
      throw new ReportedOperationFailure(noAnswer);
    }
    throw new BadGatewayException(noAnswer);
  }
}

function abortCauseIs(error: unknown, reason: unknown): boolean {
  return error instanceof Error && error.name === "AbortError" && error.cause === reason;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
