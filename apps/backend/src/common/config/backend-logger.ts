import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { Options } from "pino-http";

import { pinoConfig, redactRequestUrl, setLogPolicy } from "@repo/analytics";

import { MCP_PATH } from "../../mcp/mcp-routes";
import { classNameOf, errorCodeOf } from "../utils/error-names";
import { assistantRead } from "../utils/private-read";
import { agentLogFields, isAgentLogMessage, WITHHELD_MESSAGE } from "./agent-log-fields";
import { agentCaller, bridgedOperation } from "./agent-requests";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false;
  const prototype = Reflect.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

setLogPolicy({
  active: () => agentCaller() !== undefined || assistantRead.getStore() !== undefined,
  fields: agentLogFields,
  arguments: agentLogArguments,
});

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
  // Keep the load balancer's trace ID across tasks, log lines and error reports. An agent can send
  // its own header, so an MCP request keeps only a well-formed trace root.
  genReqId: (request) => {
    const traceId = request.headers["x-amzn-trace-id"];
    if (typeof traceId !== "string") return randomUUID();
    const url =
      "originalUrl" in request && typeof request.originalUrl === "string"
        ? request.originalUrl
        : request.url;
    if (!isMcpRequest(url)) return traceId;
    return AWS_TRACE_ROOT.exec(traceId)?.[1] ?? randomUUID();
  },
  serializers: {
    ...pinoConfig.serializers,
    // Pino serializes the request before the child-binding policy checks it.
    req: (req?: { id: string; method: string; url?: string; raw?: IncomingMessage } | null) => {
      if (typeof req?.url !== "string") return undefined;
      const { id, method, raw, url } = req;
      const operation = raw && bridgedOperation(raw);
      return {
        id,
        method,
        url: isMcpRequest(url) ? MCP_PATH : (operation ?? redactRequestUrl(url)),
      };
    },
  },
};
