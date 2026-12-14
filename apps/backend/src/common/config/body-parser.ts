import type { NestExpressApplication } from "@nestjs/platform-express";
import type { IncomingMessage } from "node:http";

import { RUN_RESULT_BODY_LIMIT_BYTES } from "@repo/api/domains/agent-change/run-result.schema";

import { MCP_PATH } from "../../mcp/mcp-routes";

type ParsedRequest = IncomingMessage & {
  originalUrl: string;
  is(type: string | string[]): unknown;
};

function isParsedRequest(message: IncomingMessage): message is ParsedRequest {
  return (
    "originalUrl" in message &&
    typeof message.originalUrl === "string" &&
    "is" in message &&
    typeof message.is === "function"
  );
}

function outsideMcp(mediaType: string) {
  return (message: IncomingMessage) => {
    if (!isParsedRequest(message)) return false;
    const path = message.originalUrl.split("?", 1)[0].toLowerCase();
    return path !== MCP_PATH && path !== `${MCP_PATH}/` && Boolean(message.is(mediaType));
  };
}

export const jsonOutsideMcp = outsideMcp("application/json");
export const urlencodedOutsideMcp = outsideMcp("application/x-www-form-urlencoded");

export function configureJsonBodyParser(app: Pick<NestExpressApplication, "useBodyParser">) {
  app.useBodyParser("json", {
    limit: RUN_RESULT_BODY_LIMIT_BYTES,
    type: (message) =>
      isParsedRequest(message) &&
      message.method === "POST" &&
      /^\/api\/v1\/agent-changes\/workbooks\/[^/]+\/run-results\/?$/i.test(
        message.originalUrl.split("?", 1)[0],
      ) &&
      Boolean(message.is(["application/json", "application/*+json"])),
  });
  app.useBodyParser("json", { limit: "10mb", type: jsonOutsideMcp });
}
