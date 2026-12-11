import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Options } from "pino-http";

import { pinoConfig, redactRequestUrl, setLogPolicy } from "@repo/analytics";

import { MCP_PATH } from "../../mcp/mcp-availability.middleware";
import { agentCaller } from "./agent-requests";

/**
 * The fields a line written during an external agent's request keeps: the call record's, the
 * failure filter's and the repository's failure codes. Anything else, such as an id the agent sent
 * or a statement quoting its search, is dropped whoever logged it.
 */
export const AGENT_LOG_FIELDS = new Set([
  "msg",
  "context",
  "tool",
  "resource",
  "operation",
  "clientId",
  "userId",
  "outcome",
  "reason",
  "durationMs",
  "route",
  "status",
  "errorCode",
  "databaseCode",
]);

setLogPolicy((fields) =>
  agentCaller()
    ? Object.fromEntries(Object.entries(fields).filter(([key]) => AGENT_LOG_FIELDS.has(key)))
    : fields,
);

const AWS_TRACE_ROOT = /(?:^|;)Root=(1-[0-9a-f]{8}-[0-9a-f]{24})(?:;|$)/;

// Express also routes case and trailing-slash variants of a path.
const isMcpRequest = (url: string | undefined) =>
  url?.split("?", 1)[0].toLowerCase().replace(/\/+$/, "") === MCP_PATH;

export const backendPinoHttpOptions: Options = {
  ...pinoConfig,
  name: "backend",
  autoLogging: false,
  // Keep the load balancer's trace ID across tasks, log lines and error reports. An agent can send
  // its own header, so an MCP request keeps only a well-formed trace root.
  genReqId: (request) => {
    const traceId = request.headers["x-amzn-trace-id"];
    if (typeof traceId !== "string") return randomUUID();
    const { originalUrl } = request as IncomingMessage & { originalUrl?: string };
    if (!isMcpRequest(originalUrl ?? request.url)) return traceId;
    return AWS_TRACE_ROOT.exec(traceId)?.[1] ?? randomUUID();
  },
  serializers: {
    ...pinoConfig.serializers,
    req: (req: { id: string; method: string; url: string }) => ({
      id: req.id,
      method: req.method,
      url: isMcpRequest(req.url) ? MCP_PATH : redactRequestUrl(req.url),
    }),
  },
};
