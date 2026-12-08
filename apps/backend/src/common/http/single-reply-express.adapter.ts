import { ExpressAdapter } from "@nestjs/platform-express";
import type { ServerResponse } from "http";

export class SingleReplyExpressAdapter extends ExpressAdapter {
  override reply(response: ServerResponse, body: unknown, statusCode?: number): unknown {
    // oRPC routes send their own response and hand Nest no body; Express throws re-sending a 204.
    if (response.writableEnded && body === undefined) {
      return response;
    }

    return super.reply(response, body, statusCode);
  }
}
