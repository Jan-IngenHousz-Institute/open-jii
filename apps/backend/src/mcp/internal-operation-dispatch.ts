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
import { randomBytes } from "node:crypto";
import { Agent, createServer, request, Server } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";

import { bindOperationPrincipal } from "./operation-principal";
import type { OperationPrincipal } from "./operation-principal";

/** How long one read may run inside the backend, answer included. */
export const OPERATION_TIMEOUT_MS = 10_000;
/** The largest answer one read may return. */
export const MAX_OPERATION_RESPONSE_BYTES = 1024 * 1024;

export interface OperationLimits {
  timeoutMs: number;
  maxResponseBytes: number;
}
export const OPERATION_LIMITS = Symbol("operation-limits");

const LOOPBACK_HOST = "127.0.0.1";
const DISPATCH_HEADER = "x-openjii-operation-dispatch";
const errorBody = z.object({ message: z.string().min(1) });
const NO_ANSWER = "The read did not return an answer this tool can pass on.";

/**
 * Runs an enrolled read through the backend's own HTTP pipeline as one researcher, so the global
 * session guard, the route's `CanAccess` rule and its handler run exactly as they do for the web.
 *
 * The read is sent to a listener on the loopback address with a one-use value bound to the
 * researcher and the exact path. The receiver ties the researcher to that request object and hands
 * it to the main listener; the session guard reads the researcher from there. No token, cookie or
 * key is forwarded.
 */
@Injectable()
export class InternalOperationDispatch implements OnApplicationShutdown {
  protected readonly pending = new Map<
    string,
    { path: string; principal: OperationPrincipal; requestId?: string }
  >();
  private readonly agent = new Agent({ keepAlive: true });
  private readonly server = createServer((req, res) => this.receive(req, res));
  private readonly limits: OperationLimits;
  private listener?: Promise<number>;

  constructor(
    private readonly adapter: HttpAdapterHost,
    @Optional() @Inject(OPERATION_LIMITS) limits?: OperationLimits,
  ) {
    this.limits = limits ?? {
      timeoutMs: OPERATION_TIMEOUT_MS,
      maxResponseBytes: MAX_OPERATION_RESPONSE_BYTES,
    };
  }

  /**
   * `requestId` is the MCP request's log id, which the read's own log lines then carry. `signal`
   * is the MCP call's: when the caller leaves, the read is abandoned as a browser's would be.
   */
  async get(
    path: string,
    principal: OperationPrincipal,
    caller: { requestId?: string; signal?: AbortSignal } = {},
  ): Promise<unknown> {
    const port = await (this.listener ??= this.listen());
    const nonce = randomBytes(32).toString("base64url");
    const deadline = AbortSignal.timeout(this.limits.timeoutMs);
    const signal = caller.signal ? AbortSignal.any([deadline, caller.signal]) : deadline;
    this.pending.set(nonce, { path, principal, requestId: caller.requestId });
    try {
      signal.throwIfAborted();
      return await this.readResponse(await this.send({ port, path, nonce, signal }));
    } catch (error) {
      if (deadline.aborted) {
        throw new GatewayTimeoutException(
          `The read took longer than ${this.limits.timeoutMs / 1000} seconds. Narrow the request, ` +
            "for example with a search term or a page, and try again.",
        );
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
  }): Promise<IncomingMessage> {
    return new Promise((resolve, reject) => {
      request(
        {
          host: LOOPBACK_HOST,
          port: call.port,
          path: call.path,
          method: call.method ?? "GET",
          headers: { [DISPATCH_HEADER]: call.nonce },
          agent: this.agent,
          signal: call.signal,
        },
        resolve,
      )
        .on("error", reject)
        .end();
    });
  }

  private listen(): Promise<number> {
    return new Promise<number>((resolve, reject) => {
      this.server.once("error", reject).listen(0, LOOPBACK_HOST, () => {
        this.server.off("error", reject);
        this.server.unref();
        const address = this.address();
        if (address) resolve(address.port);
        else reject(new Error("The operation listener did not bind."));
      });
    }).catch((error: unknown) => {
      this.listener = undefined;
      throw error;
    });
  }

  private receive(req: IncomingMessage, res: ServerResponse) {
    const nonce = req.headers[DISPATCH_HEADER];
    const dispatch = typeof nonce === "string" ? this.pending.get(nonce) : undefined;
    if (typeof nonce === "string") this.pending.delete(nonce);
    if (!dispatch || req.method !== "GET" || req.url !== dispatch.path) {
      res.writeHead(401).end();
      return;
    }

    delete req.headers[DISPATCH_HEADER];
    bindOperationPrincipal(req, dispatch.principal);
    // pino-http keeps an id already on the request instead of generating one.
    if (dispatch.requestId !== undefined) Object.assign(req, { id: dispatch.requestId });
    const api: unknown = this.adapter.httpAdapter.getHttpServer();
    if (!(api instanceof Server) || !api.emit("request", req, res)) {
      res.writeHead(500).end();
    }
  }

  private async readResponse(response: IncomingMessage): Promise<unknown> {
    const tooLarge = () => {
      response.destroy();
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

    const status = response.statusCode ?? 500;
    const body = response.headers["content-type"]?.startsWith("application/json")
      ? parseJson(Buffer.concat(chunks).toString("utf8"))
      : undefined;
    if (status >= 200 && status < 300 && body !== undefined) return body;
    const refusal = errorBody.safeParse(body);
    // Only a route's own refusal is passed on: a server error's text and Nest's answer for a path
    // no route serves, which echoes the path, stay inside.
    const unmatched =
      status === 404 && refusal.success && refusal.data.message.startsWith("Cannot GET /");
    if (status >= 400 && status < 500 && refusal.success && !unmatched) {
      throw new HttpException(refusal.data.message, status);
    }
    throw new BadGatewayException(NO_ANSWER);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
