import type { IncomingMessage } from "node:http";

import { markBridgedOperation } from "../../../../config/agent-requests";

export interface OperationPrincipal {
  id: string;
  name: string;
  email: string;
}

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
