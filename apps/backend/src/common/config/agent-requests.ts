import type { AuthInfo } from "@modelcontextprotocol/server";
import { AsyncLocalStorage } from "node:async_hooks";
import type { IncomingMessage } from "node:http";

/**
 * Names the in-app assistant in change records and logs. OAuth client IDs here are generated or are
 * metadata URLs, so no connected app can hold this one.
 */
export const ASSISTANT_CLIENT = { id: "openjii-assistant", name: "Ask openJII" } as const;

export interface BridgedRequest {
  request: IncomingMessage;
  reportedStatus?: number;
  guardRefused?: true;
}

const agents = new AsyncLocalStorage<{ caller: AuthInfo; bridgedRequest?: BridgedRequest }>();

/**
 * Runs `fn` as a request an external agent made with this verified token. Every log line written
 * meanwhile keeps only the fields `backend-logger.ts` allows, so what the agent asked for stays out.
 * A request made on an agent's behalf, such as an inner loopback call, must run under this too.
 */
export function runAsAgent<T>(caller: AuthInfo, fn: () => T, bridgedRequest?: BridgedRequest): T {
  return agents.run({ caller, bridgedRequest }, fn);
}

/** The verified token of the agent whose request is running, if one is. */
export function agentCaller(): AuthInfo | undefined {
  return agents.getStore()?.caller;
}

export function agentBridgedRequest(): BridgedRequest | undefined {
  return agents.getStore()?.bridgedRequest;
}

// Only the guard handling this exact loopback request can attest that no handler ran.
export function markGuardRefusal(request: IncomingMessage): void {
  const bridge = agentBridgedRequest();
  if (bridge?.request === request) bridge.guardRefused = true;
}

export function isUuid(value: unknown): boolean {
  return typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

/** UUIDs, generated client IDs and plain HTTPS metadata URLs can appear verbatim in telemetry. */
export function clientIdDigestPrefix(clientId: string): "cimd-" | "client-" | undefined {
  if (isUuid(clientId) || /^[A-Za-z]{32}$/.test(clientId)) return undefined;
  const url = URL.parse(clientId);
  if (url?.protocol !== "https:") return "client-";
  if (clientId.includes("?")) return "cimd-";
  if (
    !/^https:\/\/[^/]+\//i.test(clientId) ||
    /[\s#\\]/.test(clientId) ||
    url.username ||
    url.password
  ) {
    return "client-";
  }
  return undefined;
}

/** Never fall back to a private client ID if the verifier's digest is missing or malformed. */
export function agentLogClientId(caller: AuthInfo | undefined): string | undefined {
  if (!caller) return undefined;
  if (caller.clientId === ASSISTANT_CLIENT.id) return caller.clientId;
  const prefix = clientIdDigestPrefix(caller.clientId);
  if (!prefix) return caller.clientId;
  const id = caller.extra?.logClientId;
  if (typeof id !== "string" || !id.startsWith(prefix)) return undefined;
  return /^[0-9a-f]{64}$/.test(id.slice(prefix.length)) ? id : undefined;
}

/** What a bridged read is logged under when its dispatch named no read. */
export const BRIDGED_READ = "operation";

const bridgedReads = new WeakMap<IncomingMessage, string>();

/** Marks a loopback request as the bridged run of an enrolled read, which its log lines name. */
export function markBridgedOperation(request: IncomingMessage, operation = BRIDGED_READ): void {
  bridgedReads.set(request, operation);
}

/** The enrolled read a bridged request runs, which its log lines name instead of its path. */
export function bridgedOperation(request: IncomingMessage): string | undefined {
  return bridgedReads.get(request);
}
