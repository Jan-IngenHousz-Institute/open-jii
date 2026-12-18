export const MCP_CALL_MESSAGE = "MCP call";

/** Stands for a tool or address the server does not serve, instead of the name the agent sent. */
export const UNKNOWN_TARGET = "unknown";

export const MCP_CALL_OUTCOMES = ["succeeded", "refused", "failed"] as const;
export const MCP_CALL_REASONS = [
  "unauthorized",
  "forbidden",
  "insufficient_scope",
  "not_found",
  "invalid_argument",
  "cancelled",
  "conflict",
  "rejected",
  "invalid_result",
  "error",
] as const;
