import { METHODS } from "node:http";

import { zFetchItemType } from "@repo/api/domains/search/fetch.tools.schema";
import { TOOL_NAMES } from "@repo/mcp/tool-registry";

import { MCP_PATH } from "../modules/mcp/services/auth/mcp-routes";
import {
  MCP_CALL_MESSAGE,
  MCP_CALL_OUTCOMES,
  MCP_CALL_REASONS,
  UNKNOWN_TARGET,
} from "../modules/mcp/services/calls/call-log";
import type { OperationCatalogue } from "../modules/mcp/services/catalogue/operation-catalogue";
import { isClassName, isErrorCode } from "../utils/error-names";
import { agentCaller, agentLogClientId, isUuid } from "./agent-requests";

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
  "Getting experiment tables metadata",
  "Querying experiment table metadata",
  "Read experiment tables from the store",
  "Failed to get experiment table metadata",
  "Failed to resolve macro display names, falling back to IDs",
  "Looking up table columns",
  "Getting experiment data",
  "Experiment not found",
  "Experiment data query failed",
  "Experiment data read",
  "Could not read the table's newest row time; the page carries none",
  "Serving store query failed",
  "Executing SQL query",
  "Warehouse statement completed",
  "Warehouse statement failed",
  "Failed to execute SQL query",
  "Requesting new Databricks OAuth token",
  "Successfully obtained Databricks OAuth token",
  "Failed to obtain Databricks access token",
  "Failed to obtain access token",
]);

const matches = (pattern: RegExp) => (value: unknown) =>
  typeof value === "string" && pattern.test(value);
const isTraceRoot = matches(/^1-[0-9a-f]{8}-[0-9a-f]{24}$/);

export const isRequestId = (value: unknown) => isUuid(value) || isTraceRoot(value);

const experimentReads = [
  "getExperimentTables",
  "getExperimentTableMetadata",
  "getExperimentTableColumns",
  "getExperimentData",
  "getTableData",
];
const isExperimentRead = oneOf(experimentReads);
const isDataOperation = oneOf([...experimentReads, "query", "executeSqlQuery", "getAccessToken"]);

const isHttpMethod = oneOf(METHODS);
// Pino's process-wide policy is installed before Nest builds the application.
// Until bootstrap only fixed tool names are eligible for logging.
let operations: OperationCatalogue["logNames"] | undefined;
export function configureOperationLogs(catalogue: OperationCatalogue) {
  operations = catalogue.logNames;
}
const isEnrolledOperationName = (name: unknown) =>
  typeof name === "string" && operations?.methods.get(name) !== undefined;
const isFixedTool = oneOf([...TOOL_NAMES, UNKNOWN_TARGET]);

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
    (value.url === MCP_PATH ||
      (typeof value.url === "string" && operations?.methods.get(value.url) === value.method))
  );
}

type AgentFieldRule = (value: unknown, fields: Record<string, unknown>) => boolean;

/**
 * Fields used by the call record and by failure diagnostics. Each key has its own value rule.
 * The "not-found" reason comes from CanAccessGuard.
 */
export const AGENT_LOG_FIELDS = new Map<string, AgentFieldRule>([
  ["msg", isAgentLogMessage],
  ["context", isClassName],
  [
    "tool",
    (value) =>
      isFixedTool(value) ||
      (typeof value === "string" && operations?.tools.get(value) !== undefined),
  ],
  ["resource", oneOf([...zFetchItemType.options, UNKNOWN_TARGET])],
  ["operation", (value) => isEnrolledOperationName(value) || isDataOperation(value)],
  ["clientId", (value) => typeof value === "string" && value === agentLogClientId(agentCaller())],
  ["userId", (value) => isUuid(value) && value === agentCaller()?.extra?.userId],
  ["outcome", oneOf(MCP_CALL_OUTCOMES)],
  ["reason", oneOf([...MCP_CALL_REASONS, "not-found"])],
  ["durationMs", (value) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0],
  ["route", (value) => value === MCP_PATH],
  [
    "status",
    (value) => typeof value === "number" && Number.isInteger(value) && value >= 100 && value <= 599,
  ],
  // Other operations, including fetch, also log experiment IDs supplied by their callers.
  ["experimentId", (value, fields) => isExperimentRead(fields.operation) && isUuid(value)],
  ["source", oneOf(["store", "warehouse"])],
  ["kind", oneOf(["STATEMENT_REFUSED", "STATEMENT_FAILED", "REQUEST_FAILED"])],
  ["errorCode", isErrorCode],
  ["errorName", isClassName],
  ["databaseCode", matches(/^[0-9A-Z]{5}$/)],
  ["req", isAgentRequestBinding],
]);

export function agentLogFields(fields: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => AGENT_LOG_FIELDS.get(key)?.(value, fields)),
  );
}
