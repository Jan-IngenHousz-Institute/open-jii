import type { AuthInfo } from "@modelcontextprotocol/server";
import { AsyncLocalStorage } from "node:async_hooks";

const agents = new AsyncLocalStorage<AuthInfo>();

/**
 * Runs `fn` as a request an external agent made with this verified token. Every log line written
 * meanwhile keeps only the fields `backend-logger.ts` allows, so what the agent asked for stays out.
 * A request made on an agent's behalf, such as an inner loopback call, must run under this too.
 */
export function runAsAgent<T>(caller: AuthInfo, fn: () => T): T {
  return agents.run(caller, fn);
}

/** The verified token of the agent whose request is running, if one is. */
export function agentCaller(): AuthInfo | undefined {
  return agents.getStore();
}

export function isCimdClientIdWithQuery(clientId: string): boolean {
  return clientId.includes("?") && URL.parse(clientId)?.protocol === "https:";
}

/** The identifier for telemetry. A verified CIMD URL with a query only has an opaque ID here. */
export function agentLogClientId(caller: AuthInfo | undefined): string | undefined {
  if (!caller) return undefined;
  if (!isCimdClientIdWithQuery(caller.clientId)) return caller.clientId;
  const id = caller.extra?.logClientId;
  return typeof id === "string" && /^cimd-[0-9a-f]{64}$/.test(id) ? id : undefined;
}
