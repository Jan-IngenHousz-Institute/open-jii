import { METHODS } from "node:http";

import { zFetchItemType } from "@repo/api/domains/search/fetch.tools.schema";
import { TOOL_NAMES } from "@repo/mcp/tool-registry";

import { MCP_PATH } from "../../mcp/mcp-availability.middleware";
import {
  MCP_CALL_MESSAGE,
  MCP_CALL_OUTCOMES,
  MCP_CALL_REASONS,
  UNKNOWN_TARGET,
} from "../../mcp/mcp-calls";
import { ENROLLED_OPERATIONS } from "../../mcp/operation-catalogue";
import { isClassName, isErrorCode } from "../utils/error-names";
import { agentCaller, agentLogClientId } from "./agent-requests";

export const WITHHELD_MESSAGE = "Message withheld during an external agent's request";

const oneOf = (values: readonly string[]) => {
  const allowed = new Set(values);
  return (value: unknown) => typeof value === "string" && allowed.has(value);
};

export const isAgentLogMessage = oneOf([
  MCP_CALL_MESSAGE,
  WITHHELD_MESSAGE,
  "MCP request failed",
  "Repository operation failed",
  "Global search",
  "Access denied",
  "Failed to parse protocol code",
  "Listing compatible macros for protocol",
  "Failed to list compatible macros",
  "Listing macros",
  "Listing compatible protocols for macro",
  "Failed to list compatible protocols",
  "Listing workbooks",
  "Listing workbook versions",
  "Workbook version not found in workbook",
]);

const matches = (pattern: RegExp) => (value: unknown) =>
  typeof value === "string" && pattern.test(value);
const isUuid = matches(/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i);
const isGeneratedClientId = matches(/^[A-Za-z]{32}$/);
const isTraceRoot = matches(/^1-[0-9a-f]{8}-[0-9a-f]{24}$/);

export const isRequestId = (value: unknown) => isUuid(value) || isTraceRoot(value);

const isHttpMethod = oneOf(METHODS);
const isEnrolledOperationName = oneOf(ENROLLED_OPERATIONS.map(({ name }) => name));

function isAgentRequestBinding(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.keys(value).length === 3 &&
    "id" in value &&
    isRequestId(value.id) &&
    "method" in value &&
    isHttpMethod(value.method) &&
    "url" in value &&
    (value.url === MCP_PATH || (value.method === "GET" && isEnrolledOperationName(value.url)))
  );
}

function isClientId(value: unknown): boolean {
  const caller = agentCaller();
  if (typeof value !== "string" || value !== agentLogClientId(caller)) return false;
  if (value !== caller?.clientId) return true;
  if (isUuid(value) || isGeneratedClientId(value)) return true;
  // CIMD clients use an HTTPS metadata document URL as their verified identity.
  if (!/^https:\/\/[^/]+\//i.test(value) || /[\s#\\]/.test(value)) return false;
  const url = URL.parse(value);
  return !!url && !url.username && !url.password;
}

/**
 * Fields used by the call record and by failure diagnostics. Each key has its own value rule.
 * The "not-found" reason comes from CanAccessGuard.
 */
export const AGENT_LOG_FIELDS = new Map<string, (value: unknown) => boolean>([
  ["msg", isAgentLogMessage],
  ["context", isClassName],
  ["tool", oneOf([...TOOL_NAMES, UNKNOWN_TARGET])],
  ["resource", oneOf([...zFetchItemType.options, UNKNOWN_TARGET])],
  ["operation", isEnrolledOperationName],
  ["clientId", isClientId],
  ["userId", (value) => isUuid(value) && value === agentCaller()?.extra?.userId],
  ["outcome", oneOf(MCP_CALL_OUTCOMES)],
  ["reason", oneOf([...MCP_CALL_REASONS, "not-found"])],
  ["durationMs", (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0],
  ["route", (value) => value === MCP_PATH],
  [
    "status",
    (value) => typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599,
  ],
  ["errorCode", isErrorCode],
  ["errorName", isClassName],
  ["databaseCode", matches(/^[0-9A-Z]{5}$/)],
  ["req", isAgentRequestBinding],
]);

export function agentLogFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => AGENT_LOG_FIELDS.get(key)?.(value)),
  );
}
