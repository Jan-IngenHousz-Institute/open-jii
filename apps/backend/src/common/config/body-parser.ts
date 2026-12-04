import type { NestExpressApplication } from "@nestjs/platform-express";
import type { Request } from "express";
import type { IncomingMessage } from "node:http";

import { MCP_PATH } from "../../mcp/mcp-availability.middleware";

function outsideMcp(mediaType: string) {
  return (message: IncomingMessage) => {
    const request = message as Request;
    const path = request.originalUrl.split("?", 1)[0].toLowerCase();
    return path !== MCP_PATH && path !== `${MCP_PATH}/` && Boolean(request.is(mediaType));
  };
}

export const jsonOutsideMcp = outsideMcp("application/json");
export const urlencodedOutsideMcp = outsideMcp("application/x-www-form-urlencoded");

export function configureJsonBodyParser(app: Pick<NestExpressApplication, "useBodyParser">) {
  app.useBodyParser("json", { limit: "10mb", type: jsonOutsideMcp });
}
