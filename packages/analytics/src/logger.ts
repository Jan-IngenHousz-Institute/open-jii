import pino from "pino";
import type { LoggerOptions } from "pino";

import { redactRequestUrl } from "./redact-url.ts";

const isProduction = process.env.NODE_ENV === "production";

export interface LogPolicy {
  active?(): boolean;
  fields(fields: Record<string, unknown>): Record<string, unknown>;
  arguments?(args: Parameters<pino.LogFn>): Parameters<pino.LogFn>;
}

let policy: LogPolicy | undefined;

/**
 * Sets the policy for every logger built from `pinoConfig`, including existing loggers.
 * The argument hook runs before pino builds the message. The field policy runs on log
 * fields and the bindings added when creating a child.
 */
export function setLogPolicy(next: LogPolicy | undefined): void {
  policy = next;
}

function activePolicy(): LogPolicy | undefined {
  return policy?.active?.() === false ? undefined : policy;
}

function hasPinoBindings(logger: object | null): logger is { [pino.symbols.chindingsSym]: string } {
  return (
    logger !== null &&
    pino.symbols.chindingsSym in logger &&
    typeof logger[pino.symbols.chindingsSym] === "string"
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * pino resets the bindings formatter for children and keeps their bindings as a JSON fragment, so
 * the bindings this child added on top of its parent's are read back, and rewritten only when the
 * policy changes them. This hook cannot see `setBindings` on an existing child, which these paths
 * never call.
 */
function applyPolicyToBindings(child: pino.Logger): void {
  const policy = activePolicy();
  if (!policy) return;
  const chindingsSym: typeof pino.symbols.chindingsSym = pino.symbols.chindingsSym;
  const parent = Reflect.getPrototypeOf(child);
  if (
    !hasPinoBindings(child) ||
    !hasPinoBindings(parent) ||
    !child[chindingsSym].startsWith(parent[chindingsSym])
  ) {
    throw new Error("Cannot filter pino child bindings");
  }
  const inherited = parent[chindingsSym];
  const added = child[chindingsSym].slice(inherited.length);
  if (!added) return;
  const bindings: unknown = JSON.parse(`{${added.slice(1)}}`);
  if (!isRecord(bindings)) throw new Error("Invalid pino child bindings");
  const kept = policy.fields(bindings);
  if (JSON.stringify(kept) === JSON.stringify(bindings)) return;
  child[chindingsSym] =
    inherited +
    Object.entries(kept)
      .map(([key, value]) => `,${JSON.stringify(key)}:${JSON.stringify(value)}`)
      .join("");
}

export const pinoConfig: LoggerOptions = {
  level: process.env.LOG_LEVEL ?? "info",
  // In production, we want raw JSON for CloudWatch.
  // In development, we want readable logs.
  transport: !isProduction
    ? {
        target: "pino-pretty",
        options: {
          colorize: true,
          singleLine: false,
        },
      }
    : undefined,
  formatters: {
    log: (fields) => activePolicy()?.fields(fields) ?? fields,
  },
  hooks: {
    logMethod(args, method) {
      method.apply(this, activePolicy()?.arguments?.(args) ?? args);
    },
  },
  onChild: applyPolicyToBindings,
  serializers: {
    req: (req: Request & { id: string }) => ({
      id: req.id,
      method: req.method,
      url: redactRequestUrl(req.url),
    }),
    error: (e: unknown): string | Record<string, unknown> => {
      if (typeof e === "string") {
        return e;
      }

      if (e instanceof Error) {
        return {
          type: e.constructor.name,
          message: e.message,
          stack: e.stack,
        };
      }

      return String(e);
    },
  },
};

// Export a pre-configured instance for general usage (Next.js, scripts, etc.)
export const logger = pino(pinoConfig);
