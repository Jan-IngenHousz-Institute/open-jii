import type { IncomingMessage } from "node:http";

import { markBridgedOperation } from "../common/config/agent-requests";
import type { McpCaller } from "./mcp-caller";

export type OperationPrincipal = Awaited<ReturnType<McpCaller["resolve"]>>;

// Only the loopback receiver in InternalOperationDispatch writes here, so no request that arrives on
// the public listener can carry a researcher.
const principals = new WeakMap<IncomingMessage, OperationPrincipal>();

export function bindOperationPrincipal(
  request: IncomingMessage,
  principal: OperationPrincipal,
  operation?: string,
) {
  principals.set(request, principal);
  markBridgedOperation(request, operation);
}

export function operationPrincipal(request: IncomingMessage): OperationPrincipal | undefined {
  return principals.get(request);
}
