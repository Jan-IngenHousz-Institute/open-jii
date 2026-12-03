import type { IncomingMessage, ServerResponse } from "node:http";

import { AUTH_CLIENT_ADDRESS_HEADER } from "@repo/auth/options";

import { resolveForwardedClientAddress } from "../utils/forwarded-client-address";

export function setAuthClientAddress(
  request: IncomingMessage,
  _response: ServerResponse,
  next: () => void | Promise<void>,
): void | Promise<void> {
  delete request.headers[AUTH_CLIENT_ADDRESS_HEADER];
  const address = resolveForwardedClientAddress(request.headers["x-forwarded-for"]);
  if (address) request.headers[AUTH_CLIENT_ADDRESS_HEADER] = address;
  return next();
}
