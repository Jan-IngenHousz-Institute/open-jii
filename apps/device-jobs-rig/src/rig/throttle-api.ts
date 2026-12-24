import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";

import { SHORTEST_THROTTLE_SECONDS } from "./throttle.ts";
import type { Throttle } from "./throttle.ts";

export const THROTTLE_PATH = "/rig/throttle";

const zSeconds = z.coerce.number().min(SHORTEST_THROTTLE_SECONDS).default(60);

/** The rig's own switch, beside the AWS calls: PUT turns throttling on, DELETE ends it early. */
export class ThrottleApi {
  constructor(private readonly throttle: Throttle) {}

  handle(request: IncomingMessage, url: URL, response: ServerResponse): void {
    request.resume();

    if (request.method === "DELETE") {
      this.throttle.stop();
      ThrottleApi.answer(response, 200, { throttledUntil: null });
      return;
    }
    if (request.method !== "PUT") {
      ThrottleApi.answer(response, 405, { message: "Use PUT or DELETE." });
      return;
    }

    const seconds = zSeconds.safeParse(url.searchParams.get("seconds") ?? undefined);
    if (!seconds.success) {
      ThrottleApi.answer(response, 400, {
        message: `Throttle for at least ${SHORTEST_THROTTLE_SECONDS} seconds, or the SDK's own retries outlast it.`,
      });
      return;
    }

    ThrottleApi.answer(response, 200, { throttledUntil: this.throttle.start(seconds.data) });
  }

  private static answer(response: ServerResponse, status: number, body: object): void {
    response
      .writeHead(status, { "content-type": "application/json" })
      .end(`${JSON.stringify(body)}\n`);
  }
}
