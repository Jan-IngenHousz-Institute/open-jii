import type { IncomingMessage } from "node:http";

import type { McpCaller } from "./mcp-caller";

export type OperationPrincipal = Awaited<ReturnType<McpCaller["resolve"]>>;

/** What a bridged read is logged under when its dispatch named no read. */
export const BRIDGED_READ = "operation";

// Only the loopback receiver in InternalOperationDispatch writes here, so no request that arrives on
// the public listener can carry a researcher.
const bridged = new WeakMap<
  IncomingMessage,
  { principal: OperationPrincipal; operation: string }
>();

export function bindOperationPrincipal(
  request: IncomingMessage,
  principal: OperationPrincipal,
  operation = BRIDGED_READ,
) {
  bridged.set(request, { principal, operation });
}

export function operationPrincipal(request: IncomingMessage): OperationPrincipal | undefined {
  return bridged.get(request)?.principal;
}

/** The enrolled read a bridged request runs, which its log lines name instead of its path. */
export function bridgedOperation(request: IncomingMessage): string | undefined {
  return bridged.get(request)?.operation;
}
