import { ExpressAdapter } from "@nestjs/platform-express";
import type { Response } from "express";

export class SingleReplyExpressAdapter extends ExpressAdapter {
  override reply(response: Response, body: unknown, statusCode?: number): unknown {
    // oRPC routes send their own response before Nest replies, and Express throws re-sending a 204.
    if (response.writableEnded) {
      return response;
    }

    return super.reply(response, body, statusCode);
  }
}
