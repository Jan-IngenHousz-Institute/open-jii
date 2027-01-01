import { createServer } from "node:http";
import type { IncomingMessage, Server, ServerResponse } from "node:http";

import type { JobsApi } from "./jobs-api.ts";
import type { ObjectsApi } from "./objects-api.ts";
import { THINGS_PATH } from "./things-api.ts";
import type { ThingsApi } from "./things-api.ts";
import { THROTTLE_PATH } from "./throttle-api.ts";
import type { ThrottleApi } from "./throttle-api.ts";

/** `Credential=<key id>/<date>/<region>/<service>/aws4_request` */
const SIGNED_SERVICE = /Credential=[^/]+\/\d+\/[^/]+\/([^/]+)\/aws4_request/;

/** One address for both AWS services. A call's signature says which of the two it is meant for. */
export class HttpEndpoint {
  readonly server: Server;

  constructor(
    private readonly jobs: JobsApi,
    private readonly objects: ObjectsApi,
    private readonly throttle: ThrottleApi,
    private readonly things: ThingsApi,
  ) {
    this.server = createServer((request, response) => {
      this.route(request, response).catch((error: unknown) => {
        console.error(error);
        response.writeHead(500).end();
      });
    });
  }

  private async route(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname === THROTTLE_PATH) {
      this.throttle.handle(request, url, response);
      return;
    }
    if (url.pathname.startsWith(THINGS_PATH)) {
      this.things.handle(request, url, response);
      return;
    }

    const [, service] = SIGNED_SERVICE.exec(request.headers.authorization ?? "") ?? [];
    if (service === "iot") {
      return this.jobs.handle(request, url, response);
    }
    if (service === "s3") {
      return this.objects.handle(request, url, response);
    }

    request.resume();
    response.writeHead(403).end("Call the rig with an AWS SDK client for IoT or S3.\n");
  }
}
