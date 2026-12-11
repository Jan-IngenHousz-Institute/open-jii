import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Options } from "pino-http";

import { pinoConfig, redactRequestUrl, setLogPolicy } from "@repo/analytics";

import { MCP_PATH } from "../../mcp/mcp-availability.middleware";
import { MCP_CALL_MESSAGE } from "../../mcp/mcp-calls";
import { classNameOf, errorCodeOf, isClassName } from "../utils/error-names";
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
  "errorName",
  "databaseCode",
]);

/** Stands in for a message written during an agent's request that was not a fixed one. */
export const WITHHELD_MESSAGE = "Message withheld during an external agent's request";

const AGENT_LOG_MESSAGES = new Set([
  MCP_CALL_MESSAGE,
  WITHHELD_MESSAGE,
  "MCP request failed",
  "Repository operation failed",
  "Global search",
  "Access denied",
  "Failed to parse protocol code",
]);

const isAgentLogMessage = (value: unknown) =>
  typeof value === "string" && AGENT_LOG_MESSAGES.has(value);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" &&
  value !== null &&
  [Object.prototype, null].includes(Object.getPrototypeOf(value) as object | null);

// Only scalar values: an object or array under an allowed key could carry anything. A static Nest
// logger's last argument becomes the context, so it must read as a class name. The policy also
// rewrites the bindings of a child logger created during an agent's request; a child bound before
// the request, such as the request's own logger, holds nothing the agent sent and keeps its bindings.
setLogPolicy((fields) =>
  agentCaller()
    ? Object.fromEntries(
        Object.entries(fields).filter(
          ([key, value]) =>
            AGENT_LOG_FIELDS.has(key) &&
            ["string", "number", "boolean"].includes(typeof value) &&
            (key !== "context" || isClassName(value)) &&
            (key !== "msg" || isAgentLogMessage(value)),
        ),
      )
    : fields,
);

/**
 * The arguments of a log call made during an agent's request, as pino should see them. pino builds
 * the message from a string argument, or from an error's message, before the policy sees the fields,
 * so only a fixed `msg` in an object survives; anything else becomes `WITHHELD_MESSAGE`, keeping the
 * error's class and failure code.
 */
function agentLogArguments(args: unknown[]): [Record<string, unknown>] {
  const [first] = args;
  const fields = isPlainObject(first) ? first : {};
  if (isAgentLogMessage(fields.msg)) return [fields];
  const error = [first, fields.err, ...args.slice(1)].find((arg) => arg instanceof Error);
  const { err: _err, ...rest } = fields;
  return [
    {
      ...rest,
      msg: WITHHELD_MESSAGE,
      ...(error && { errorName: classNameOf(error), errorCode: errorCodeOf(error) }),
    },
  ];
}

const AWS_TRACE_ROOT = /(?:^|;)Root=(1-[0-9a-f]{8}-[0-9a-f]{24})(?:;|$)/;

// Express also routes case and trailing-slash variants of a path.
const isMcpRequest = (url: string | undefined) =>
  url?.split("?", 1)[0].toLowerCase().replace(/\/+$/, "") === MCP_PATH;

export const backendPinoHttpOptions: Options = {
  ...pinoConfig,
  name: "backend",
  autoLogging: false,
  hooks: {
    logMethod(args, method) {
      method.apply(this, agentCaller() ? agentLogArguments(args) : args);
    },
  },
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
    // The request is a child binding, which pino writes through this serializer and never through
    // the policy: it keeps only the id, the method and, for an MCP request, the constant path.
    req: (req: { id: string; method: string; url: string }) => ({
      id: req.id,
      method: req.method,
      url: isMcpRequest(req.url) ? MCP_PATH : redactRequestUrl(req.url),
    }),
  },
};
