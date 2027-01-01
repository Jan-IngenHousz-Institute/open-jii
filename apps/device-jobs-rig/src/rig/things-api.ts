import type { IncomingMessage, ServerResponse } from "node:http";

import type { ThingRegistry } from "./thing-registry.ts";

export const THINGS_PATH = "/rig/things/";

/** The rig's own switch, beside the AWS calls: DELETE makes AWS IoT forget a thing. */
export class ThingsApi {
  constructor(private readonly things: ThingRegistry) {}

  handle(request: IncomingMessage, url: URL, response: ServerResponse): void {
    request.resume();

    if (request.method !== "DELETE") {
      ThingsApi.answer(response, 405, { message: "Use DELETE." });
      return;
    }

    const thingName = decodeURIComponent(url.pathname.slice(THINGS_PATH.length));
    if (!this.things.delete(thingName)) {
      ThingsApi.answer(response, 404, { message: `Thing ${thingName} cannot be found.` });
      return;
    }

    ThingsApi.answer(response, 200, { deleted: thingName });
  }

  private static answer(response: ServerResponse, status: number, body: object): void {
    response
      .writeHead(status, { "content-type": "application/json" })
      .end(`${JSON.stringify(body)}\n`);
  }
}
