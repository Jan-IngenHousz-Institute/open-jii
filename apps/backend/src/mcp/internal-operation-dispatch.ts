import { HttpException, Injectable, InternalServerErrorException } from "@nestjs/common";
import type { OnApplicationShutdown } from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { randomUUID } from "node:crypto";
import { Agent, createServer, request, Server } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

import type { McpCaller } from "./mcp-caller";

type Principal = Awaited<ReturnType<McpCaller["resolve"]>>;

const host = "127.0.0.1";
const dispatchHeader = "x-openjii-operation-dispatch";
const principals = new WeakMap<IncomingMessage, Principal>();
const errorBody = z.object({ message: z.string() });
const maxResponseBytes = 1024 * 1024;

export function operationPrincipal(request: IncomingMessage) {
  return principals.get(request);
}

@Injectable()
export class InternalOperationDispatch implements OnApplicationShutdown {
  private readonly pending = new Map<string, { path: string; user: Principal }>();
  private readonly agent = new Agent({ keepAlive: true });
  private readonly server = createServer((req, res) => this.receive(req, res));
  private listener?: Promise<number>;

  constructor(private readonly adapter: HttpAdapterHost) {}

  async get(path: string, user: Principal): Promise<unknown> {
    const port = await (this.listener ??= this.listen());
    const nonce = randomUUID();
    this.pending.set(nonce, { path, user });
    try {
      return await new Promise((resolve, reject) => {
        const call = request(
          {
            host,
            port,
            path,
            method: "GET",
            headers: { [dispatchHeader]: nonce },
            agent: this.agent,
            signal: AbortSignal.timeout(10_000),
          },
          (response) => void this.readResponse(response).then(resolve, reject),
        );
        call.on("error", reject).end();
      });
    } finally {
      this.pending.delete(nonce);
    }
  }

  onApplicationShutdown() {
    this.agent.destroy();
    this.server.close();
  }

  private async listen(): Promise<number> {
    await new Promise<void>((resolve, reject) =>
      this.server.once("error", reject).listen(0, host, resolve),
    );
    const address = this.server.address();
    if (!address || typeof address === "string")
      throw new Error("Operation listener did not bind.");
    return address.port;
  }

  private receive(req: IncomingMessage, res: ServerResponse) {
    const nonce = req.headers[dispatchHeader];
    const dispatch = typeof nonce === "string" ? this.pending.get(nonce) : undefined;
    if (
      !dispatch ||
      typeof nonce !== "string" ||
      req.method !== "GET" ||
      req.url !== dispatch.path
    ) {
      res.writeHead(401).end();
      return;
    }

    this.pending.delete(nonce);
    delete req.headers[dispatchHeader];
    principals.set(req, dispatch.user);
    const api: unknown = this.adapter.httpAdapter.getHttpServer();
    if (!(api instanceof Server) || !api.emit("request", req, res)) {
      res.writeHead(500).end();
    }
  }

  private async readResponse(response: IncomingMessage): Promise<unknown> {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response.iterator()) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      bytes += buffer.length;
      if (bytes > maxResponseBytes) {
        throw new InternalServerErrorException("Operation response exceeded 1 MiB.");
      }
      chunks.push(buffer);
    }
    if (!response.headers["content-type"]?.startsWith("application/json")) {
      throw new InternalServerErrorException("The operation did not return JSON.");
    }

    const body: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const status = response.statusCode ?? 500;
    if (status >= 200 && status < 300) return body;
    const error = errorBody.safeParse(body);
    throw new HttpException(error.success ? error.data.message : "The operation failed.", status);
  }
}
