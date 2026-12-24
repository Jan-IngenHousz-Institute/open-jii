import { once } from "node:events";
import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";

/**
 * A stand-in for PostHog that switches the given flags on for every caller. The web server
 * and the backend each decide a flag themselves, so pointing their PostHog host at this is
 * what switches a flag on for both. Every other POST, such as an event batch or a captured
 * exception, is accepted and dropped.
 */
export class FlagServer {
  private constructor(
    private readonly server: Server,
    readonly origin: string,
  ) {}

  static async start(flags: readonly string[], port = 0, host = "127.0.0.1"): Promise<FlagServer> {
    const answer = JSON.stringify({
      flags: Object.fromEntries(flags.map((key) => [key, { key, enabled: true, variant: null }])),
    });

    const server = createServer((request, response) => {
      void FlagServer.receive(request, response, answer).catch(() => response.writeHead(400).end());
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(port, host, resolve);
    });

    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("The flag server did not listen on a TCP port");
    }
    return new FlagServer(server, `http://${host}:${address.port}`);
  }

  private static async receive(
    request: IncomingMessage,
    response: ServerResponse,
    answer: string,
  ): Promise<void> {
    if (request.method !== "POST") {
      response.writeHead(404).end();
      return;
    }

    // Every caller gets the same flags, so a request is drained unread.
    request.resume();
    await once(request, "end");
    const isFlagRequest = new URL(request.url ?? "/", "http://127.0.0.1").pathname === "/flags/";
    response
      .writeHead(200, { "Content-Type": "application/json" })
      .end(isFlagRequest ? answer : "{}");
  }

  close(): Promise<void> {
    return new Promise((resolve, reject) => {
      this.server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}
